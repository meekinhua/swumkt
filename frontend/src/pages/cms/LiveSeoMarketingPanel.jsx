import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/hooks/queries';
import { cmsApi } from './cmsApi';
import { HOME_FAQ_ITEMS, MARKETING_PILLAR_GROUPS } from '../learn/marketingMeta';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const SEO_PAGE_TABS = [
  { key: 'home', label: 'หน้าหลัก (/)' },
  { key: 'showcase', label: 'Showcase แบรนด์ (/showcase)' },
  { key: 'brand_monitor', label: 'Brand Monitor (/brand-monitor)' },
  { key: 'learn', label: 'ศูนย์ความรู้ (/learn)' },
  { key: 'videos', label: 'Video Academy (/learn/videos)' },
];

const DEFAULT_SEO_TEXT = {
  home: {
    title: 'การตลาด มศว (SWU MKT) — ความรู้การตลาดวิชาการ & ผู้ประกอบการ + เครื่องมือวิจัยฟรี',
    description: 'แพลตฟอร์มการตลาดครบวงจรโดยสาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ (มศว) รวมหลักวิชาการ (STP, 4Ps, Brand Equity, Conjoint Analysis) การตลาดภาคปฏิบัติสำหรับผู้ประกอบการ SME วิดีโอสอนฟรี และเครื่องมือวิจัยตลาดให้ทดลองใช้จริง',
    ogImage: '',
  },
  showcase: {
    title: 'วิจัยแบรนด์ & ภาพลักษณ์แบรนด์ไทย (Brand Equity · Brand Image Monitor · Conjoint) | SWU MKT Showcase',
    description: 'รวมคลังวิจัยแบรนด์ไทยเปิดสาธารณะ วัดคุณค่าแบรนด์ (Brand Equity ตามกรอบ Aaker), ส่องภาพลักษณ์แบรนด์เรียลไทม์ 36 หมวด 269 แบรนด์ (Brand Image Monitor) และ Conjoint Analysis โดยสาขาการตลาด มศว',
    ogImage: '',
  },
  brand_monitor: {
    title: 'Brand Image Monitor · ส่องภาพลักษณ์แบรนด์ 36 หมวด 269 แบรนด์ไทยจาก Secondary Data ฟรี | SWU MKT',
    description: 'เปรียบเทียบภาพลักษณ์แบรนด์ไทย 36 หมวดธุรกิจ 269 แบรนด์ (อ้างอิง Thailand Social Awards + Major Players) จาก 8 แหล่งข้อมูลสาธารณะ: Google/Bing News, Pantip, Global Press, App Store TH, Google/YouTube Suggest, Wikipedia และความจำวิกฤต 12 เดือน',
    ogImage: '',
  },
  learn: {
    title: 'ศูนย์ความรู้การตลาด · วิชาการ ผู้ประกอบการ & วิดีโอสอน | SWU MKT',
    description: 'คลังความรู้การตลาดครบ 2 มิติจากสาขาการตลาด มศว — หลักวิชาการ (STP, 4Ps, SWOT, Brand Equity, Conjoint) การตลาด SME ภาคปฏิบัติ และวิดีโอสอนการตลาดฟรี',
    ogImage: '',
  },
  videos: {
    title: 'วิดีโอสอนการตลาดฟรี · เรียนการตลาดวิชาการ & SME | SWU MKT',
    description: 'ดูวิดีโอสอนการตลาดฟรีจากสาขาการตลาด มศว ครอบคลุมทั้งพื้นฐานวิชาการ (STP, Positioning, 4Ps, Brand Equity) และการตลาดภาคปฏิบัติผู้ประกอบการ พร้อมเครื่องมือวิจัยตลาดใช้ฟรี',
    ogImage: '',
  },
};

const DEFAULT_HOME_COPY = {
  pillarsEyebrow: '● MARKETING KNOWLEDGE SYSTEM',
  pillarsHeading: 'การตลาดครบ 2 มิติ:',
  pillarsAccent: 'วิชาการ',
  pillarsHeadingSuffix: '× ภาคปฏิบัติผู้ประกอบการ',
  pillarsLede: 'เลือกเส้นทางความรู้ที่ตรงเป้าหมายของคุณ — ปูฐานทฤษฎีการตลาดและการวิจัยระดับมหาวิทยาลัย หรือหยิบคู่มือภาคปฏิบัติสำหรับเจ้าของธุรกิจไปลงมือทำได้ทันที',
  pillarsCtaLabel: 'อ่านคู่มือหลัก: การตลาดคืออะไร? →',
  pillarsCtaPath: '/learn/marketing',
  videoEyebrow: 'SWU MKT VIDEO ACADEMY · เรียนฟรี',
  videoHeading: 'วิดีโอสอนการตลาด',
  videoAccent: 'ตั้งแต่ศูนย์จนลงมือทำจริง',
  videoLede: 'คลาสวิดีโอสั้นกระชับจากหลักสูตรการตลาด มศว — เรียนรู้ STP, การตั้งราคา, การสร้างแบรนด์ SME พร้อมเชื่อมไปทดลองใช้เครื่องมือวิจัยตลาดจริงฟรีทันที',
  videoCtaLabel: 'เข้าสู่หน้า Video Academy →',
  videoCtaPath: '/learn/videos',
  faqEyebrow: '● MARKETING FAQ',
  faqHeading: 'คำถามที่พบบ่อยเรื่องการตลาดและการวิจัยตลาด',
};

const DEFAULT_VIDEOS_COPY = {
  eyebrow: '● SWU MKT VIDEO ACADEMY · เรียนการตลาดฟรี',
  heading: 'วิดีโอสอน',
  headingAccent: 'การตลาด',
  headingLine2: 'เข้าใจง่าย ใช้ได้จริง.',
  lede: 'ย่อยแก่นวิชาการตลาดระดับมหาวิทยาลัย (Kotler · Aaker · STP · Conjoint) ให้ผู้ประกอบการ SME นักศึกษา และนักการตลาดดูจบแล้วเอาไปวางแผน ตั้งราคา และวัดผลต่อได้ทันทีในแพลตฟอร์มเดียว',
  toolsEyebrow: '● PRACTICE WHAT YOU LEARN · ทำจริงทันที',
  toolsHeading: 'เรียนจบแล้ว ไม่ต้องหยุดแค่ทฤษฎี —',
  toolsAccent: 'ลองใช้เครื่องมือวิจัยตลาดฟรี',
  toolsLede: 'สิ่งที่ทำให้ SWU MKT แตกต่างจากการดูคลิปทั่วไป คือผู้ประกอบการและนักศึกษาสามารถเอาสิ่งที่เพิ่งดูจบมาลงมือวิเคราะห์แบรนด์ ทดสอบราคา และวาง Customer Journey บนเว็บนี้ได้ทันที',
};

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export default function LiveSeoMarketingPanel() {
  const qc = useQueryClient();
  const [sectionTab, setSectionTab] = useState('seo');
  const [seoTab, setSeoTab] = useState('home');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [seoPages, setSeoPages] = useState(() => clone(DEFAULT_SEO_TEXT));
  const [siteBrand, setSiteBrand] = useState({
    siteName: 'การตลาด มศว · SWU MKT Marketing Platform',
    orgName: 'สาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ',
    orgNameEn: 'Department of Marketing, Srinakharinwirot University',
  });
  const [homeCopy, setHomeCopy] = useState(() => ({ ...DEFAULT_HOME_COPY }));
  const [videosCopy, setVideosCopy] = useState(() => ({ ...DEFAULT_VIDEOS_COPY }));
  const [pillarGroups, setPillarGroups] = useState(() => clone(MARKETING_PILLAR_GROUPS));
  const [faqItems, setFaqItems] = useState(() => clone(HOME_FAQ_ITEMS));
  const [liveCount, setLiveCount] = useState({ seoOverrides: 0, homeKeys: 0 });

  const loadLive = async () => {
    setLoading(true);
    try {
      const [sRes, seoRes] = await Promise.all([
        cmsApi.getSettings(),
        axios.get(`${API}/cms/seo`),
      ]);
      const s = sRes.data || {};
      const seoApi = seoRes.data || {};
      const mergedPages = clone(DEFAULT_SEO_TEXT);
      for (const k of ['home', 'showcase', 'brand_monitor', 'learn', 'videos']) {
        const src = (s.seo && s.seo[k]) || (seoApi.pages && seoApi.pages[k]) || {};
        mergedPages[k] = {
          title: src.title ?? mergedPages[k].title,
          description: src.description ?? mergedPages[k].description,
          ogImage: src.ogImage ?? '',
        };
      }
      setSeoPages(mergedPages);
      if (s.seo?.site || seoApi.site) {
        setSiteBrand((prev) => ({ ...prev, ...(seoApi.site || {}), ...(s.seo?.site || {}) }));
      }
      const h = s.home || {};
      setHomeCopy({ ...DEFAULT_HOME_COPY, ...Object.fromEntries(Object.keys(DEFAULT_HOME_COPY).map((k) => [k, h[k] ?? DEFAULT_HOME_COPY[k]])) });
      if (Array.isArray(h.pillarGroups) && h.pillarGroups.length > 0) {
        setPillarGroups(clone(h.pillarGroups));
      } else {
        setPillarGroups(clone(MARKETING_PILLAR_GROUPS));
      }
      if (Array.isArray(h.faqItems) && h.faqItems.length > 0) {
        setFaqItems(clone(h.faqItems));
      } else {
        setFaqItems(clone(HOME_FAQ_ITEMS));
      }
      const v = s.videos || {};
      setVideosCopy({ ...DEFAULT_VIDEOS_COPY, ...Object.fromEntries(Object.keys(DEFAULT_VIDEOS_COPY).map((k) => [k, v[k] ?? DEFAULT_VIDEOS_COPY[k]])) });
      setLiveCount({
        seoOverrides: Object.keys(s.seo || {}).length,
        homeKeys: Object.keys(s.home || {}).length,
      });
    } catch {
      toast.error('โหลดการตั้งค่า Live SEO & Content ไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLive();
  }, []);

  const refreshCaches = async () => {
    await qc.invalidateQueries({ queryKey: queryKeys.siteSettings });
    await qc.invalidateQueries({ queryKey: queryKeys.landing });
    await loadLive();
  };

  const saveAll = async () => {
    setSaving(true);
    try {
      const payload = {
        seo: {
          home: seoPages.home,
          showcase: seoPages.showcase,
          brand_monitor: seoPages.brand_monitor,
          learn: seoPages.learn,
          videos: seoPages.videos,
          site: siteBrand,
        },
        home: {
          ...homeCopy,
          pillarGroups,
          faqItems,
        },
        videos: videosCopy,
      };
      await cmsApi.patchSettings(payload);
      await refreshCaches();
      toast.success('บันทึก Live SEO & Content สำเร็จ — มีผลบนเว็บหลักทันทีโดยไม่ต้อง Deploy ใหม่');
    } catch (e) {
      toast.error(e?.response?.data?.detail || 'บันทึก Live Settings ไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const resetPath = async (path, label) => {
    try {
      await cmsApi.unsetSetting(path);
      await refreshCaches();
      toast.success(`รีเซ็ต "${label}" กลับค่าเริ่มต้นเรียบร้อย`);
    } catch {
      toast.error('รีเซ็ตไม่สำเร็จ');
    }
  };

  const updateGroupField = (idx, field, val) => {
    setPillarGroups((prev) => prev.map((g, i) => (i === idx ? { ...g, [field]: val } : g)));
  };

  const updateGroupLink = (gIdx, lIdx, field, val) => {
    setPillarGroups((prev) => prev.map((g, i) => (
      i !== gIdx ? g : {
        ...g,
        links: (g.links || []).map((lnk, j) => (j === lIdx ? { ...lnk, [field]: val } : lnk)),
      }
    )));
  };

  const addGroupLink = (gIdx) => {
    setPillarGroups((prev) => prev.map((g, i) => (
      i !== gIdx ? g : { ...g, links: [...(g.links || []), { label: '', to: '/learn/', tag: 'GUIDE' }] }
    )));
  };

  const removeGroupLink = (gIdx, lIdx) => {
    setPillarGroups((prev) => prev.map((g, i) => (
      i !== gIdx ? g : { ...g, links: (g.links || []).filter((_, j) => j !== lIdx) }
    )));
  };

  const curSeo = seoPages[seoTab] || DEFAULT_SEO_TEXT.home;

  return (
    <div className="bg-white border border-neutral-200 rounded-lg p-6" data-testid="cms-live-seo-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-3 border-b border-neutral-100">
        <div>
          <h2 className="font-mono text-xs uppercase tracking-wider text-neutral-700 font-semibold">
            ● Live SEO, Marketing Pillars, Video Academy & FAQ (ไม่ต้อง Deploy ใหม่)
          </h2>
          <p className="text-xs text-neutral-500 mt-1">
            แก้ไขข้อความและ SEO Meta ของเว็บหลักได้ทันทีผ่าน <code className="bg-neutral-100 px-1 rounded">/api/cms/settings</code> (กำลังมี override: SEO {liveCount.seoOverrides} ส่วน · Home {liveCount.homeKeys} คีย์)
          </p>
        </div>
        <button
          type="button"
          onClick={saveAll}
          disabled={saving || loading}
          data-testid="live-seo-save-btn"
          className="px-4 py-2 bg-emerald-600 text-white text-xs font-mono uppercase rounded hover:bg-emerald-700 disabled:opacity-50"
        >
          {saving ? 'Saving Live...' : 'Save Live SEO & Content ✓'}
        </button>
      </div>

      {/* Section tabs */}
      <div className="flex flex-wrap gap-2 mb-5">
        {[
          { id: 'seo', label: '1. Page SEO Meta & Schema' },
          { id: 'pillars', label: '2. Marketing 2 มิติ (วิชาการ × SME)' },
          { id: 'videos', label: '3. Video Academy Copy' },
          { id: 'faq', label: `4. Marketing FAQ (${faqItems.length})` },
        ].map((tb) => (
          <button
            key={tb.id}
            type="button"
            onClick={() => setSectionTab(tb.id)}
            data-testid={`live-tab-${tb.id}`}
            className={`px-3 py-1.5 rounded text-xs font-mono transition ${
              sectionTab === tb.id
                ? 'bg-neutral-900 text-white'
                : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
            }`}
          >
            {tb.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="text-xs text-neutral-400 py-6 font-mono">Loading live settings...</div>
      ) : (
        <>
          {sectionTab === 'seo' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1.5">
                  {SEO_PAGE_TABS.map((pt) => (
                    <button
                      key={pt.key}
                      type="button"
                      onClick={() => setSeoTab(pt.key)}
                      data-testid={`seo-page-tab-${pt.key}`}
                      className={`px-3 py-1 rounded text-xs border ${
                        seoTab === pt.key
                          ? 'border-blue-600 bg-blue-50 text-blue-700 font-semibold'
                          : 'border-neutral-200 text-neutral-600 hover:bg-neutral-50'
                      }`}
                    >
                      {pt.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => resetPath(`seo.${seoTab}`, `SEO หน้า ${seoTab}`)}
                  className="text-xs font-mono text-red-600 hover:underline"
                >
                  ↺ รีเซ็ต SEO หน้านี้เป็นค่าเริ่มต้น
                </button>
              </div>

              <div>
                <div className="flex justify-between text-[11px] font-mono text-neutral-500 mb-1">
                  <span>Title Tag ({seoTab})</span>
                  <span className={(curSeo.title || '').length > 65 ? 'text-amber-600' : ''}>
                    {(curSeo.title || '').length} chars
                  </span>
                </div>
                <input
                  value={curSeo.title || ''}
                  onChange={(e) => setSeoPages((p) => ({ ...p, [seoTab]: { ...p[seoTab], title: e.target.value } }))}
                  data-testid={`seo-input-${seoTab}-title`}
                  className="w-full border border-neutral-300 rounded px-3 py-2 text-sm"
                />
              </div>

              <div>
                <div className="flex justify-between text-[11px] font-mono text-neutral-500 mb-1">
                  <span>Meta Description ({seoTab})</span>
                  <span className={(curSeo.description || '').length > 165 ? 'text-amber-600' : ''}>
                    {(curSeo.description || '').length} chars
                  </span>
                </div>
                <textarea
                  rows={3}
                  value={curSeo.description || ''}
                  onChange={(e) => setSeoPages((p) => ({ ...p, [seoTab]: { ...p[seoTab], description: e.target.value } }))}
                  data-testid={`seo-input-${seoTab}-description`}
                  className="w-full border border-neutral-300 rounded px-3 py-2 text-sm"
                />
              </div>

              <div>
                <div className="text-[11px] font-mono text-neutral-500 mb-1">
                  OG / Share Image URL ({seoTab} — ปล่อยว่างใช้โลโก้ มศว)
                </div>
                <input
                  value={curSeo.ogImage || ''}
                  onChange={(e) => setSeoPages((p) => ({ ...p, [seoTab]: { ...p[seoTab], ogImage: e.target.value } }))}
                  placeholder="https://swumkt.org/..."
                  data-testid={`seo-input-${seoTab}-ogimage`}
                  className="w-full border border-neutral-300 rounded px-3 py-2 text-sm"
                />
              </div>

              <div className="pt-3 border-t border-neutral-100 grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <div className="text-[11px] font-mono text-neutral-500 mb-1">Schema Site Name</div>
                  <input
                    value={siteBrand.siteName || ''}
                    onChange={(e) => setSiteBrand((b) => ({ ...b, siteName: e.target.value }))}
                    className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <div className="text-[11px] font-mono text-neutral-500 mb-1">Org Name (TH)</div>
                  <input
                    value={siteBrand.orgName || ''}
                    onChange={(e) => setSiteBrand((b) => ({ ...b, orgName: e.target.value }))}
                    className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <div className="text-[11px] font-mono text-neutral-500 mb-1">Org Name (EN)</div>
                  <input
                    value={siteBrand.orgNameEn || ''}
                    onChange={(e) => setSiteBrand((b) => ({ ...b, orgNameEn: e.target.value }))}
                    className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
            </div>
          )}

          {sectionTab === 'pillars' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3 bg-neutral-50 rounded border border-neutral-200">
                <div>
                  <div className="text-[11px] font-mono text-neutral-500 mb-1">Section Eyebrow</div>
                  <input value={homeCopy.pillarsEyebrow} onChange={(e) => setHomeCopy({ ...homeCopy, pillarsEyebrow: e.target.value })}
                         className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-xs bg-white" />
                </div>
                <div>
                  <div className="text-[11px] font-mono text-neutral-500 mb-1">Heading + Accent + Suffix</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <input value={homeCopy.pillarsHeading} onChange={(e) => setHomeCopy({ ...homeCopy, pillarsHeading: e.target.value })}
                           className="border border-neutral-300 rounded px-2 py-1.5 text-xs bg-white" />
                    <input value={homeCopy.pillarsAccent} onChange={(e) => setHomeCopy({ ...homeCopy, pillarsAccent: e.target.value })}
                           className="border border-neutral-300 rounded px-2 py-1.5 text-xs bg-white" />
                    <input value={homeCopy.pillarsHeadingSuffix} onChange={(e) => setHomeCopy({ ...homeCopy, pillarsHeadingSuffix: e.target.value })}
                           className="border border-neutral-300 rounded px-2 py-1.5 text-xs bg-white" />
                  </div>
                </div>
                <div className="md:col-span-2">
                  <div className="text-[11px] font-mono text-neutral-500 mb-1">Pillars Lede</div>
                  <textarea rows={2} value={homeCopy.pillarsLede} onChange={(e) => setHomeCopy({ ...homeCopy, pillarsLede: e.target.value })}
                            className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-xs bg-white" />
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {pillarGroups.map((g, gIdx) => (
                  <div key={g.key || gIdx} className="border border-neutral-200 rounded-lg p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono uppercase font-semibold text-neutral-700">
                        Track: {g.key}
                      </span>
                      <button type="button" onClick={() => addGroupLink(gIdx)} className="text-xs text-blue-600 hover:underline">
                        + เพิ่มลิงก์บทเรียน
                      </button>
                    </div>
                    <input
                      value={g.title || ''}
                      onChange={(e) => updateGroupField(gIdx, 'title', e.target.value)}
                      placeholder="ชื่อหัวข้อ"
                      className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-sm font-medium"
                    />
                    <textarea
                      rows={2}
                      value={g.desc || ''}
                      onChange={(e) => updateGroupField(gIdx, 'desc', e.target.value)}
                      placeholder="คำอธิบาย"
                      className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-xs"
                    />
                    <div className="space-y-2">
                      {(g.links || []).map((lnk, lIdx) => (
                        <div key={lIdx} className="flex gap-1.5 items-center">
                          <input
                            value={lnk.tag || ''}
                            onChange={(e) => updateGroupLink(gIdx, lIdx, 'tag', e.target.value)}
                            placeholder="TAG"
                            className="w-20 border border-neutral-300 rounded px-2 py-1 text-[11px] font-mono"
                          />
                          <input
                            value={lnk.label || ''}
                            onChange={(e) => updateGroupLink(gIdx, lIdx, 'label', e.target.value)}
                            placeholder="ชื่อบทความ"
                            className="flex-1 border border-neutral-300 rounded px-2 py-1 text-xs"
                          />
                          <input
                            value={lnk.to || ''}
                            onChange={(e) => updateGroupLink(gIdx, lIdx, 'to', e.target.value)}
                            placeholder="/learn/..."
                            className="w-40 border border-neutral-300 rounded px-2 py-1 text-xs font-mono"
                          />
                          <button type="button" onClick={() => removeGroupLink(gIdx, lIdx)}
                                  className="px-2 py-1 text-xs text-red-600 hover:bg-red-50 rounded">✕</button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {sectionTab === 'videos' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="space-y-3 border border-neutral-200 rounded p-4">
                <div className="text-xs font-mono font-semibold text-neutral-700 uppercase">แบนเนอร์ Video Academy บนหน้าแรก (/)</div>
                <input value={homeCopy.videoEyebrow} onChange={(e) => setHomeCopy({ ...homeCopy, videoEyebrow: e.target.value })}
                       placeholder="Eyebrow" className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-xs" />
                <div className="grid grid-cols-2 gap-2">
                  <input value={homeCopy.videoHeading} onChange={(e) => setHomeCopy({ ...homeCopy, videoHeading: e.target.value })}
                         placeholder="Heading" className="border border-neutral-300 rounded px-2.5 py-1.5 text-sm" />
                  <input value={homeCopy.videoAccent} onChange={(e) => setHomeCopy({ ...homeCopy, videoAccent: e.target.value })}
                         placeholder="Accent" className="border border-neutral-300 rounded px-2.5 py-1.5 text-sm" />
                </div>
                <textarea rows={3} value={homeCopy.videoLede} onChange={(e) => setHomeCopy({ ...homeCopy, videoLede: e.target.value })}
                          className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-xs" />
                <div className="grid grid-cols-2 gap-2">
                  <input value={homeCopy.videoCtaLabel} onChange={(e) => setHomeCopy({ ...homeCopy, videoCtaLabel: e.target.value })}
                         placeholder="CTA Label" className="border border-neutral-300 rounded px-2.5 py-1.5 text-xs" />
                  <input value={homeCopy.videoCtaPath} onChange={(e) => setHomeCopy({ ...homeCopy, videoCtaPath: e.target.value })}
                         placeholder="CTA Path" className="border border-neutral-300 rounded px-2.5 py-1.5 text-xs font-mono" />
                </div>
              </div>

              <div className="space-y-3 border border-neutral-200 rounded p-4">
                <div className="text-xs font-mono font-semibold text-neutral-700 uppercase">หน้า /learn/videos (Hero & Self-Selling Tools)</div>
                <input value={videosCopy.eyebrow} onChange={(e) => setVideosCopy({ ...videosCopy, eyebrow: e.target.value })}
                       placeholder="Eyebrow" className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-xs" />
                <div className="grid grid-cols-3 gap-1.5">
                  <input value={videosCopy.heading} onChange={(e) => setVideosCopy({ ...videosCopy, heading: e.target.value })}
                         placeholder="Heading" className="border border-neutral-300 rounded px-2 py-1.5 text-xs" />
                  <input value={videosCopy.headingAccent} onChange={(e) => setVideosCopy({ ...videosCopy, headingAccent: e.target.value })}
                         placeholder="Accent" className="border border-neutral-300 rounded px-2 py-1.5 text-xs" />
                  <input value={videosCopy.headingLine2} onChange={(e) => setVideosCopy({ ...videosCopy, headingLine2: e.target.value })}
                         placeholder="Line 2" className="border border-neutral-300 rounded px-2 py-1.5 text-xs" />
                </div>
                <textarea rows={2} value={videosCopy.lede} onChange={(e) => setVideosCopy({ ...videosCopy, lede: e.target.value })}
                          className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-xs" />
                <input value={videosCopy.toolsHeading} onChange={(e) => setVideosCopy({ ...videosCopy, toolsHeading: e.target.value })}
                       placeholder="Tools Heading" className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-xs" />
                <input value={videosCopy.toolsAccent} onChange={(e) => setVideosCopy({ ...videosCopy, toolsAccent: e.target.value })}
                       placeholder="Tools Accent" className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-xs" />
                <textarea rows={2} value={videosCopy.toolsLede} onChange={(e) => setVideosCopy({ ...videosCopy, toolsLede: e.target.value })}
                          className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-xs" />
              </div>
            </div>
          )}

          {sectionTab === 'faq' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-2">
                  <input
                    value={homeCopy.faqEyebrow}
                    onChange={(e) => setHomeCopy({ ...homeCopy, faqEyebrow: e.target.value })}
                    placeholder="FAQ Eyebrow"
                    className="border border-neutral-300 rounded px-2.5 py-1.5 text-xs"
                  />
                  <input
                    value={homeCopy.faqHeading}
                    onChange={(e) => setHomeCopy({ ...homeCopy, faqHeading: e.target.value })}
                    placeholder="FAQ Heading"
                    data-testid="live-faq-heading-input"
                    className="border border-neutral-300 rounded px-2.5 py-1.5 text-sm"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setFaqItems((p) => [...p, { q: '', a: '' }])}
                  className="px-3 py-1.5 text-xs bg-neutral-100 rounded hover:bg-neutral-200 font-mono"
                >
                  + เพิ่มคำถาม FAQ
                </button>
              </div>

              <div className="space-y-3">
                {faqItems.map((item, idx) => (
                  <div key={idx} className="border border-neutral-200 rounded p-3 space-y-2 bg-neutral-50/50">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono text-neutral-400">#{idx + 1}</span>
                      <input
                        value={item.q || ''}
                        onChange={(e) => setFaqItems((prev) => prev.map((it, i) => (i === idx ? { ...it, q: e.target.value } : it)))}
                        placeholder="คำถาม (Q)"
                        className="flex-1 border border-neutral-300 rounded px-2.5 py-1.5 text-sm bg-white font-medium"
                      />
                      <button
                        type="button"
                        onClick={() => setFaqItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="px-2 py-1 text-xs text-red-600 hover:bg-red-50 rounded"
                      >
                        ลบ
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      value={item.a || ''}
                      onChange={(e) => setFaqItems((prev) => prev.map((it, i) => (i === idx ? { ...it, a: e.target.value } : it)))}
                      placeholder="คำตอบ (A)"
                      className="w-full border border-neutral-300 rounded px-2.5 py-1.5 text-xs bg-white"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
