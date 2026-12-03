import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import { cmsApi } from './cmsApi';
import LiveSeoMarketingPanel from './LiveSeoMarketingPanel';
import { youtubeId } from '../../components/SlideMedia';
import { isLlmExternalOnly } from '@/lib/llmErrors';
import { apiErrorText } from '@/lib/apiError';
import { useAiGate } from '@/components/AiPolicyNote';
import { useExternalDialog } from '@/hooks/useExternalDialog';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const auth = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });

const emptySlide = () => ({
  eyebrow: '', heroPre: ['', ''], heroAccentIdx: 1, lede: '',
  mantra: ['', '', ''], mantraAccentIdx: 1,
  image: '', imageAlt: '', imageCaption: '',
});

const emptyTool = () => ({ tag: '', t: '', s: '', p: '/' });

const DEFAULT_FEATURED_ART = { mode: 'auto', count: 4, ids: [] };
const DEFAULT_FEATURED_BR = { mode: 'auto', count: 5, ids: [] };
const DEFAULT_EDITOR_PICK = {
  enabled: false, study_id: null, study_method: null,
  headline: null, subhead: null,
  image_base64: null, image_mime: null, image_url: null,
};

const CmsLandingPage = () => {
  const [doc, setDoc] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [genIdx, setGenIdx] = useState(-1);
  const [pickGenLoading, setPickGenLoading] = useState(false);
  const imageOff = useAiGate('cms.image').blocked;
  const ext = useExternalDialog();
  // Images: the user gets the prompt for their own image tool, then uploads the picture with the normal upload button.
  const imagePromptDialog = (prompt, aspect) => ext.open({
    title: 'พรอมต์สร้างภาพ — ใช้กับเครื่องมือสร้างภาพของคุณ แล้วอัปโหลดภาพด้วยปุ่ม Upload',
    promptRequest: { method: 'POST', url: `${API}/cms/ai/generate-image/external-prompt`, data: { prompt, aspect } },
  });
  const [articlesPool, setArticlesPool] = useState([]);
  const [brandsPool, setBrandsPool] = useState([]);
  const [cjPool, setCjPool] = useState([]);

  const load = async () => {
    setLoading(true);
    try {
      const [r, ar, br, cj] = await Promise.all([
        axios.get(`${API}/cms/landing`),
        axios.get(`${API}/cms/posts/public?type=article&limit=200`),
        axios.get(`${API}/brand-equity/showcase`),
        axios.get(`${API}/conjoint/showcase`),
      ]);
      const d = r.data;
      // Backfill defaults if missing
      if (!d.featured_articles) d.featured_articles = { ...DEFAULT_FEATURED_ART };
      if (!d.featured_brands) d.featured_brands = { ...DEFAULT_FEATURED_BR };
      if (!d.showcase_editor_pick) d.showcase_editor_pick = { ...DEFAULT_EDITOR_PICK };
      setDoc(d);
      setArticlesPool(ar.data?.items || []);
      setBrandsPool(br.data?.showcases || []);
      setCjPool(cj.data?.showcases || []);
    } catch { toast.error('โหลด landing ไม่สำเร็จ'); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const save = async () => {
    setSaving(true);
    try {
      await axios.put(`${API}/cms/landing`, doc, auth());
      toast.success('บันทึก + เผยแพร่หน้าแรกเรียบร้อย');
    } catch (e) { toast.error(apiErrorText(e, 'บันทึกไม่สำเร็จ')); }
    finally { setSaving(false); }
  };

  const reset = async () => {
    if (!window.confirm('คืนค่า default ทั้งหมด? เนื้อหาที่แก้จะหายไป')) return;
    try {
      const r = await axios.post(`${API}/cms/landing/reset`, {}, auth());
      setDoc(r.data);
      toast.success('คืนค่า default แล้ว');
    } catch { toast.error('Reset ไม่สำเร็จ'); }
  };

  const generateSlideImage = async (idx) => {
    const slide = doc.slides[idx];
    const desc = slide.imageAlt || slide.heroPre?.join(' ') || 'editorial photograph';
    const prompt = `${desc}. Editorial cover photo for a Thai marketing research platform hero section. Modern Thai+international consumer context. No text on image.`;
    if (imageOff) { imagePromptDialog(prompt, '4:3'); return; }
    setGenIdx(idx);
    try {
      const r = await cmsApi.aiImage({ prompt, aspect: '4:3' });
      updateSlide(idx, 'image', r.data.image_data_url);
      toast.success('สร้างภาพ AI เสร็จแล้ว');
    } catch (e) { if (isLlmExternalOnly(e)) imagePromptDialog(prompt, '4:3'); else toast.error(apiErrorText(e, 'สร้างภาพไม่สำเร็จ')); }
    finally { setGenIdx(-1); }
  };

  const updateSlide = (i, key, val) => {
    setDoc(d => {
      const slides = [...d.slides];
      slides[i] = { ...slides[i], [key]: val };
      return { ...d, slides };
    });
  };
  const moveSlide = (i, dir) => {
    setDoc(d => {
      const slides = [...d.slides];
      const j = i + dir;
      if (j < 0 || j >= slides.length) return d;
      [slides[i], slides[j]] = [slides[j], slides[i]];
      return { ...d, slides };
    });
  };
  const addSlide = () => setDoc(d => ({ ...d, slides: [...d.slides, emptySlide()] }));
  const removeSlide = (i) => {
    if (doc.slides.length <= 1) { toast.error('ต้องมีอย่างน้อย 1 slide'); return; }
    setDoc(d => ({ ...d, slides: d.slides.filter((_, k) => k !== i) }));
  };

  const updateTool = (i, key, val) => {
    setDoc(d => {
      const tools = [...d.tools];
      tools[i] = { ...tools[i], [key]: val };
      return { ...d, tools };
    });
  };
  const moveTool = (i, dir) => {
    setDoc(d => {
      const tools = [...d.tools];
      const j = i + dir;
      if (j < 0 || j >= tools.length) return d;
      [tools[i], tools[j]] = [tools[j], tools[i]];
      return { ...d, tools };
    });
  };
  const addTool = () => setDoc(d => ({ ...d, tools: [...d.tools, emptyTool()] }));
  const removeTool = (i) => setDoc(d => ({ ...d, tools: d.tools.filter((_, k) => k !== i) }));

  const updateSection = (key, field, val) => {
    setDoc(d => ({ ...d, [key]: { ...d[key], [field]: val } }));
  };

  // ===== Editor's Pick (Showcase) =====
  const updatePick = (field, val) => {
    setDoc(d => ({
      ...d,
      showcase_editor_pick: { ...(d.showcase_editor_pick || DEFAULT_EDITOR_PICK), [field]: val },
    }));
  };
  const uploadPickImage = async (file) => {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { toast.error('ไฟล์ใหญ่เกิน 4MB'); return; }
    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = String(e.target?.result || '');
      const [head, b64] = dataUrl.split(',');
      const mime = (head.match(/data:(.*?);/) || [])[1] || 'image/png';
      updatePick('image_base64', b64);
      updatePick('image_mime', mime);
      updatePick('image_url', null);  // clear URL when uploading
      toast.success('อัปโหลดภาพแล้ว');
    };
    reader.readAsDataURL(file);
  };
  const generatePickImage = async () => {
    const pick = doc.showcase_editor_pick || {};
    const headline = pick.headline || '';
    const studyName = (() => {
      if (pick.study_method === 'brand_equity') {
        const s = brandsPool.find(x => x.id === pick.study_id);
        return s?.brand_name || '';
      }
      if (pick.study_method === 'conjoint') {
        const s = cjPool.find(x => x.id === pick.study_id);
        return s?.brand_name || s?.title || '';
      }
      return '';
    })();
    const prompt = `Editorial magazine cover photo, ${studyName} ${headline}. Minimalist, Thai context, marketing research aesthetic, vibrant editorial colors, no text on image.`;
    if (imageOff) { imagePromptDialog(prompt, '16:9'); return; }
    setPickGenLoading(true);
    try {
      const r = await cmsApi.aiImage({ prompt, aspect: '16:9' });
      const dataUrl = r.data.image_data_url || '';
      const [head, b64] = dataUrl.split(',');
      const mime = (head.match(/data:(.*?);/) || [])[1] || 'image/png';
      updatePick('image_base64', b64);
      updatePick('image_mime', mime);
      updatePick('image_url', null);
      toast.success('สร้างภาพ AI สำเร็จ');
    } catch (e) {
      if (isLlmExternalOnly(e)) imagePromptDialog(prompt, '16:9'); else toast.error(apiErrorText(e, 'สร้างภาพไม่สำเร็จ'));
    } finally { setPickGenLoading(false); }
  };

  if (loading || !doc) return <div className="p-8 text-neutral-500">Loading...</div>;

  return (
    <div className="min-h-screen bg-neutral-50" data-testid="cms-landing-page">
      <header className="bg-white border-b border-neutral-200 sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link to="/admin/cms" className="text-sm font-mono uppercase tracking-wider hover:underline">← CMS</Link>
            <span className="text-neutral-300">|</span>
            <div>
              <div className="text-xs font-mono uppercase tracking-widest text-red-600">● Landing Page Manager</div>
              <h1 className="text-xl font-serif tracking-tight">จัดการหน้าแรก / Home</h1>
            </div>
          </div>
          <div className="flex gap-2">
            <button onClick={reset} data-testid="landing-reset-btn"
                    className="px-4 py-2 border border-red-500 text-red-600 text-xs font-mono uppercase rounded-full hover:bg-red-50">
              Reset Default
            </button>
            <button onClick={save} disabled={saving} data-testid="landing-save-btn"
                    className="px-5 py-2 bg-blue-600 text-white text-sm font-mono uppercase rounded-full hover:bg-blue-700 disabled:opacity-50">
              {saving ? 'Saving...' : 'Save & Publish →'}
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-6 py-6 space-y-6">
        {/* Rotation timing */}
        <Card title="● Rotation">
          <Field label="Auto-rotate interval (ms)" type="number"
                 value={doc.rotation_ms}
                 testid="landing-rotation-ms"
                 on={v => setDoc(d => ({ ...d, rotation_ms: parseInt(v) || 5500 }))}/>
        </Card>

        {/* Hero slides */}
        <Card title={`● Hero Slides (${doc.slides.length})`} action={
          <button onClick={addSlide} data-testid="landing-add-slide-btn"
                  className="px-3 py-1 text-xs font-mono uppercase border border-neutral-900 rounded-full">
            + Add Slide
          </button>
        }>
          <div className="space-y-3" data-testid="landing-slides-list">
            {doc.slides.map((s, i) => (
              <div key={i} data-testid={`landing-slide-${i}`}
                   className="border border-neutral-200 rounded-lg p-4 bg-neutral-50/50">
                <div className="flex items-center justify-between mb-3">
                  <div className="text-xs font-mono uppercase text-red-600">Slide {String(i + 1).padStart(2, '0')}</div>
                  <div className="flex gap-1">
                    <IconBtn onClick={() => moveSlide(i, -1)} disabled={i === 0} testid={`slide-up-${i}`}>↑</IconBtn>
                    <IconBtn onClick={() => moveSlide(i, +1)} disabled={i === doc.slides.length - 1} testid={`slide-down-${i}`}>↓</IconBtn>
                    <IconBtn onClick={() => removeSlide(i)} testid={`slide-remove-${i}`} danger>×</IconBtn>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <Field label="Eyebrow" value={s.eyebrow} on={v => updateSlide(i, 'eyebrow', v)} testid={`slide-${i}-eyebrow`}/>
                  <Field label="Caption (image badge)" value={s.imageCaption} on={v => updateSlide(i, 'imageCaption', v)} testid={`slide-${i}-caption`}/>
                </div>

                <div className="mt-3">
                  <label className="block text-xs font-mono uppercase tracking-wider mb-1">Headline lines (each on own line)</label>
                  <textarea value={(s.heroPre || []).join('\n')} rows={3}
                            onChange={e => updateSlide(i, 'heroPre', e.target.value.split('\n'))}
                            data-testid={`slide-${i}-hero`}
                            className="w-full border border-neutral-300 rounded px-3 py-2 text-sm font-serif"/>
                  <Field label="Accent line index (0 = first line, 1 = second...)" type="number"
                         value={s.heroAccentIdx}
                         on={v => updateSlide(i, 'heroAccentIdx', parseInt(v) || 0)}
                         testid={`slide-${i}-heroaccentidx`}/>
                </div>

                <div className="mt-3">
                  <Label>Lede paragraph</Label>
                  <textarea value={s.lede} rows={3}
                            onChange={e => updateSlide(i, 'lede', e.target.value)}
                            data-testid={`slide-${i}-lede`}
                            className="w-full border border-neutral-300 rounded px-3 py-2 text-sm"/>
                </div>

                <div className="mt-3">
                  <label className="block text-xs font-mono uppercase tracking-wider mb-1">Mantra words (· separator, each on own line)</label>
                  <textarea value={(s.mantra || []).join('\n')} rows={3}
                            onChange={e => updateSlide(i, 'mantra', e.target.value.split('\n'))}
                            data-testid={`slide-${i}-mantra`}
                            className="w-full border border-neutral-300 rounded px-3 py-2 text-sm font-serif"/>
                  <Field label="Mantra accent word index" type="number"
                         value={s.mantraAccentIdx}
                         on={v => updateSlide(i, 'mantraAccentIdx', parseInt(v) || 0)}
                         testid={`slide-${i}-mantraaccentidx`}/>
                </div>

                {/* Image (legacy single — used as fallback when no `media` items) */}
                <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="md:col-span-2">
                    <Label>Cover image (URL / data URI / AI gen) — used as fallback if no media items below</Label>
                    <input value={s.image || ''}
                           onChange={e => updateSlide(i, 'image', e.target.value)}
                           data-testid={`slide-${i}-image`}
                           className="w-full border border-neutral-300 rounded px-3 py-2 text-sm font-mono"/>
                    <Field label="Image alt (also used as AI prompt seed)"
                           value={s.imageAlt || ''} on={v => updateSlide(i, 'imageAlt', v)}
                           testid={`slide-${i}-imagealt`}/>
                    <button onClick={() => generateSlideImage(i)} disabled={genIdx === i} title={imageOff ? 'AI สร้างภาพของระบบปิดอยู่ — คลิกเพื่อรับพรอมต์ไปใช้กับเครื่องมือสร้างภาพของคุณเอง' : undefined}
                            data-testid={`slide-${i}-ai-image-btn`}
                            className="mt-2 px-4 py-1.5 bg-blue-600 text-white text-xs font-mono uppercase rounded-full disabled:opacity-50">
                      {genIdx === i ? '⏳ Generating...' : '✨ AI Generate Image'}
                    </button>
                  </div>
                  <div>
                    {s.image ? (
                      <img src={s.image} alt="preview" data-testid={`slide-${i}-preview`}
                           className="w-full rounded border border-neutral-200 aspect-[4/3] object-cover"/>
                    ) : (
                      <div className="w-full aspect-[4/3] border-2 border-dashed border-neutral-300 rounded flex items-center justify-center text-neutral-400 text-xs">
                        no image
                      </div>
                    )}
                  </div>
                </div>

                {/* Multi-media gallery — images + YouTube videos auto-rotated in the hero */}
                <SlideMediaEditor
                  items={s.media || []}
                  onChange={(next) => updateSlide(i, 'media', next)}
                  prefix={`slide-${i}-media`}
                />

                {/* CTA URL — make the whole hero slide clickable to this destination */}
                <div className="mt-3 p-3 rounded border-2 border-red-200 bg-red-50/50"
                     data-testid={`slide-${i}-cta-block`}>
                  <Label>🔗 CTA URL — ลิงก์ปลายทางเมื่อคลิก hero สไลด์นี้ (ว่างไว้ = ไม่ clickable)</Label>
                  <input value={s.cta_url || ''}
                         onChange={e => updateSlide(i, 'cta_url', e.target.value)}
                         placeholder="/learn/my-article  หรือ  https://example.com/news"
                         data-testid={`slide-${i}-cta-url`}
                         className="w-full border border-neutral-300 rounded px-3 py-2 text-sm font-mono"/>
                  <p className="text-[11px] text-neutral-500 mt-1 italic">
                    รองรับทั้ง internal path (เริ่มด้วย <code className="font-mono">/</code>) และ external URL (เริ่มด้วย <code className="font-mono">http(s)://</code> เปิดแท็บใหม่)
                  </p>
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* Tools */}
        <Card title={`● Open Tools (${doc.tools.length})`} action={
          <button onClick={addTool} data-testid="landing-add-tool-btn"
                  className="px-3 py-1 text-xs font-mono uppercase border border-neutral-900 rounded-full">
            + Add Tool
          </button>
        }>
          <div className="grid grid-cols-1 gap-2" data-testid="landing-tools-list">
            {doc.tools.map((t, i) => (
              <div key={i} data-testid={`landing-tool-${i}`}
                   className="border border-neutral-200 rounded-lg p-3 grid grid-cols-1 md:grid-cols-12 gap-2 items-start">
                <input value={t.tag} onChange={e => updateTool(i, 'tag', e.target.value)}
                       placeholder="TAG" data-testid={`tool-${i}-tag`}
                       className="md:col-span-2 border border-neutral-300 rounded px-2 py-1.5 text-xs font-mono uppercase"/>
                <input value={t.t} onChange={e => updateTool(i, 't', e.target.value)}
                       placeholder="Title" data-testid={`tool-${i}-title`}
                       className="md:col-span-3 border border-neutral-300 rounded px-2 py-1.5 text-sm font-serif"/>
                <input value={t.s} onChange={e => updateTool(i, 's', e.target.value)}
                       placeholder="Subtitle / description" data-testid={`tool-${i}-sub`}
                       className="md:col-span-4 border border-neutral-300 rounded px-2 py-1.5 text-sm"/>
                <input value={t.p} onChange={e => updateTool(i, 'p', e.target.value)}
                       placeholder="/path" data-testid={`tool-${i}-path`}
                       className="md:col-span-2 border border-neutral-300 rounded px-2 py-1.5 text-sm font-mono"/>
                <div className="md:col-span-1 flex gap-1 justify-end">
                  <IconBtn onClick={() => moveTool(i, -1)} disabled={i === 0} testid={`tool-up-${i}`}>↑</IconBtn>
                  <IconBtn onClick={() => moveTool(i, +1)} disabled={i === doc.tools.length - 1} testid={`tool-down-${i}`}>↓</IconBtn>
                  <IconBtn onClick={() => removeTool(i)} testid={`tool-remove-${i}`} danger>×</IconBtn>
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* Knowledge Hub */}
        <Card title="● Knowledge Hub Section">
          <SectionEditor data={doc.knowledge_hub} on={(f, v) => updateSection('knowledge_hub', f, v)} prefix="kh"/>
        </Card>

        {/* Featured Articles */}
        <Card title="● Featured Articles (หน้าแรก)">
          <FeaturedPicker
            label="บทความ"
            config={doc.featured_articles}
            on={(field, val) => setDoc(d => ({ ...d, featured_articles: { ...d.featured_articles, [field]: val } }))}
            pool={articlesPool}
            getId={(a) => a.slug}
            getTitle={(a) => a.title}
            getSubtitle={(a) => `${a.category || '-'} · ${a.read_min || 5} min`}
            prefix="art"
          />
        </Card>

        {/* Featured Brands */}
        <Card title="● Featured Brands (หน้าแรก)">
          <FeaturedPicker
            label="แบรนด์"
            config={doc.featured_brands}
            on={(field, val) => setDoc(d => ({ ...d, featured_brands: { ...d.featured_brands, [field]: val } }))}
            pool={brandsPool}
            getId={(s) => s.id}
            getTitle={(s) => s.brand_name || s.name || s.title || '(untitled)'}
            getSubtitle={(s) => `${s.category || '-'} · n=${s.response_count || 0}`}
            prefix="br"
          />
        </Card>

        {/* Editor's Pick on /showcase */}
        <Card title="★ Editor's Pick (หน้า Showcase)">
          <EditorPickEditor
            pick={doc.showcase_editor_pick || DEFAULT_EDITOR_PICK}
            on={updatePick}
            bePool={brandsPool}
            cjPool={cjPool}
            onUpload={uploadPickImage}
            onGenerate={generatePickImage}
            generating={pickGenLoading}
            generateOff={imageOff}
          />
        </Card>

        {/* About Band */}
        <Card title="● About Band (dark)">
          <SectionEditor data={doc.about_band} on={(f, v) => updateSection('about_band', f, v)} prefix="ab"/>
        </Card>

        {/* Live SEO, Marketing Pillars, Video Academy & FAQ Panel */}
        <LiveSeoMarketingPanel />

        <div className="text-center pt-4">
          <button onClick={save} disabled={saving} data-testid="landing-save-bottom-btn"
                  className="px-8 py-3 bg-blue-600 text-white text-sm font-mono uppercase rounded-full hover:bg-blue-700 disabled:opacity-50">
            {saving ? 'Saving...' : 'Save & Publish →'}
          </button>
        </div>
      </div>
      {ext.dialog}
    </div>
  );
};

const FeaturedPicker = ({ label, config, on, pool, getId, getTitle, getSubtitle, prefix }) => {
  const cfg = config || { mode: 'auto', count: 4, ids: [] };
  const toggleId = (id) => {
    const ids = cfg.ids || [];
    on('ids', ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]);
  };
  const moveId = (i, dir) => {
    const ids = [...(cfg.ids || [])];
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    on('ids', ids);
  };

  return (
    <div className="space-y-3" data-testid={`featured-${prefix}`}>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-mono uppercase tracking-wider mb-1">Mode</label>
          <select value={cfg.mode || 'auto'} onChange={e => on('mode', e.target.value)}
                  data-testid={`featured-${prefix}-mode`}
                  className="w-full border border-neutral-300 rounded px-3 py-1.5 text-sm">
            <option value="auto">Auto (ล่าสุด/popular)</option>
            <option value="random">Random (สุ่มจาก pool)</option>
            <option value="fixed">Fixed (admin เลือกเอง)</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-mono uppercase tracking-wider mb-1">จำนวนที่จะแสดง</label>
          <input type="number" value={cfg.count || 4}
                 onChange={e => on('count', parseInt(e.target.value) || 4)}
                 data-testid={`featured-${prefix}-count`}
                 className="w-full border border-neutral-300 rounded px-3 py-1.5 text-sm"/>
        </div>
        <div className="flex items-end">
          <div className="text-xs text-neutral-500">
            {cfg.mode === 'auto' && `แสดง ${label} ${cfg.count || 4} ตัวล่าสุด/popular อัตโนมัติ`}
            {cfg.mode === 'random' && `สุ่ม ${cfg.count || 4} ตัวจาก pool ${cfg.ids?.length ? `${cfg.ids.length} ที่เลือกไว้` : 'ทั้งหมด'}`}
            {cfg.mode === 'fixed' && `แสดง ${label} ที่เลือก ${cfg.ids?.length || 0} ตัว ตามลำดับ (ไม่เกิน ${cfg.count || 4})`}
          </div>
        </div>
      </div>

      {/* Selected list (ordered, with reorder) */}
      {(cfg.ids || []).length > 0 && (
        <div className="border border-blue-200 rounded p-3 bg-blue-50/40">
          <div className="text-xs font-mono uppercase mb-2 text-blue-700">
            ที่เลือกไว้ ({cfg.ids.length}) — ลากลำดับด้วย ↑↓
          </div>
          <div className="space-y-1" data-testid={`featured-${prefix}-selected`}>
            {(cfg.ids || []).map((id, i) => {
              const item = pool.find(x => getId(x) === id);
              return (
                <div key={id}
                     className="flex items-center gap-2 bg-white border border-neutral-200 rounded px-2 py-1.5">
                  <span className="text-[10px] font-mono text-neutral-400 w-5">{String(i+1).padStart(2,'0')}</span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-serif truncate">{item ? getTitle(item) : `(missing: ${id})`}</div>
                    <div className="text-[10px] text-neutral-500 truncate">{item ? getSubtitle(item) : id}</div>
                  </div>
                  <IconBtn onClick={() => moveId(i, -1)} disabled={i === 0} testid={`featured-${prefix}-up-${i}`}>↑</IconBtn>
                  <IconBtn onClick={() => moveId(i, +1)} disabled={i === cfg.ids.length - 1} testid={`featured-${prefix}-down-${i}`}>↓</IconBtn>
                  <IconBtn onClick={() => toggleId(id)} testid={`featured-${prefix}-remove-${i}`} danger>×</IconBtn>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Pool picker */}
      <details className="border border-neutral-200 rounded">
        <summary className="px-3 py-2 cursor-pointer text-xs font-mono uppercase hover:bg-neutral-50"
                 data-testid={`featured-${prefix}-toggle-pool`}>
          ▸ เลือก {label} ({pool.length} รายการ)
        </summary>
        <div className="max-h-72 overflow-auto border-t border-neutral-200">
          {pool.map(item => {
            const id = getId(item);
            const picked = (cfg.ids || []).includes(id);
            return (
              <button key={id} onClick={() => toggleId(id)}
                      data-testid={`featured-${prefix}-item-${id}`}
                      className={`w-full text-left px-3 py-2 text-xs border-b border-neutral-100 hover:bg-neutral-50 ${picked ? 'bg-blue-50' : ''}`}>
                <div className="font-serif text-sm">{getTitle(item)} {picked && <span className="text-blue-600">· ✓</span>}</div>
                <div className="text-neutral-500">{getSubtitle(item)}</div>
              </button>
            );
          })}
          {pool.length === 0 && <div className="p-4 text-center text-neutral-400 text-xs">— ไม่มี {label} ใน pool —</div>}
        </div>
      </details>
    </div>
  );
};

const EditorPickEditor = ({ pick, on, bePool, cjPool, onUpload, onGenerate, generating, generateOff }) => {
  const method = pick.study_method;
  const pool = method === 'brand_equity' ? bePool : (method === 'conjoint' ? cjPool : []);
  const previewSrc = pick.image_base64
    ? `data:${pick.image_mime || 'image/png'};base64,${pick.image_base64}`
    : (pick.image_url || '');
  return (
    <div className="space-y-4" data-testid="editor-pick-editor">
      <div className="flex items-center gap-3 pb-3 border-b border-neutral-200">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={!!pick.enabled}
                 onChange={e => on('enabled', e.target.checked)}
                 data-testid="editor-pick-enabled"/>
          <span className="text-sm">เปิดใช้งานบนหน้า <code>/showcase</code></span>
        </label>
        <span className="text-[11px] text-neutral-500">
          แสดง 1 งานวิจัยที่ admin เลือก เป็น hero card ดึงสายตาก่อนเข้า list
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <Label>วิธีวิจัย</Label>
          <select value={method || ''} onChange={e => { on('study_method', e.target.value || null); on('study_id', null); }}
                  data-testid="editor-pick-method"
                  className="w-full border border-neutral-300 rounded px-3 py-1.5 text-sm">
            <option value="">— เลือกวิธี —</option>
            <option value="brand_equity">Brand Equity</option>
            <option value="conjoint">Conjoint</option>
          </select>
        </div>
        <div>
          <Label>เลือกงานวิจัย ({pool.length})</Label>
          <select value={pick.study_id || ''} onChange={e => on('study_id', e.target.value || null)}
                  disabled={!method}
                  data-testid="editor-pick-study"
                  className="w-full border border-neutral-300 rounded px-3 py-1.5 text-sm disabled:bg-neutral-100">
            <option value="">— เลือก study —</option>
            {pool.map(s => (
              <option key={s.id} value={s.id}>
                {method === 'brand_equity'
                  ? `${s.brand_name || '(no name)'} · ${s.category || '-'} · n=${s.response_count || 0}`
                  : `${s.brand_name || s.title || '(no title)'} · ${s.category || '-'}`}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <Field label="หัวข้อ (ทับชื่อ study ถ้าใส่)" value={pick.headline || ''}
               on={v => on('headline', v || null)} testid="editor-pick-headline"/>
      </div>
      <div>
        <Label>คำโปรย / Subhead</Label>
        <textarea value={pick.subhead || ''} rows={2}
                  onChange={e => on('subhead', e.target.value || null)}
                  data-testid="editor-pick-subhead"
                  placeholder="คำโปรยสั้นๆ ดึงสายตาให้คนคลิกเข้าไปดู"
                  className="w-full border border-neutral-300 rounded px-3 py-2 text-sm"/>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
        <div className="space-y-2">
          <Label>ภาพประกอบ</Label>
          <div className="flex flex-wrap gap-2">
            <label className="px-3 py-1.5 text-xs font-mono uppercase border border-neutral-900 rounded-full cursor-pointer hover:bg-neutral-900 hover:text-white">
              ↑ Upload
              <input type="file" accept="image/*" hidden
                     onChange={e => onUpload(e.target.files?.[0])}
                     data-testid="editor-pick-upload"/>
            </label>
            <button onClick={onGenerate} disabled={generating} title={generateOff ? 'AI สร้างภาพของระบบปิดอยู่ — คลิกเพื่อรับพรอมต์ไปใช้กับเครื่องมือสร้างภาพของคุณเอง' : undefined}
                    data-testid="editor-pick-generate"
                    className="px-3 py-1.5 text-xs font-mono uppercase border border-blue-600 text-blue-600 rounded-full hover:bg-blue-600 hover:text-white disabled:opacity-50">
              {generating ? 'AI กำลังสร้าง…' : '✨ AI Generate'}
            </button>
            {previewSrc && (
              <button onClick={() => { on('image_base64', null); on('image_mime', null); on('image_url', null); }}
                      data-testid="editor-pick-clear-image"
                      className="px-3 py-1.5 text-xs font-mono uppercase border border-red-400 text-red-600 rounded-full hover:bg-red-50">
                × Clear
              </button>
            )}
          </div>
          <Field label="หรือใส่ URL ภาพ" value={pick.image_url || ''}
                 on={v => { on('image_url', v || null); if (v) { on('image_base64', null); on('image_mime', null); } }}
                 testid="editor-pick-image-url"
                 placeholder="https://..."/>
        </div>
        <div>
          {previewSrc ? (
            <img src={previewSrc} alt="editor pick preview"
                 className="w-full aspect-[16/9] object-cover rounded border border-neutral-200"
                 data-testid="editor-pick-preview"/>
          ) : (
            <div className="w-full aspect-[16/9] border-2 border-dashed border-neutral-300 rounded flex items-center justify-center text-neutral-400 text-xs">
              ยังไม่มีภาพ — upload หรือ AI generate
            </div>
          )}
        </div>
      </div>
    </div>
  );
};



// ─────────────────────────────────────────────────────────────────────
// Multi-media editor for a single slide — handles images + YouTube URLs
// ─────────────────────────────────────────────────────────────────────
const SlideMediaEditor = ({ items, onChange, prefix }) => {
  const update = (idx, key, val) => {
    const next = items.map((m, i) => i === idx ? { ...m, [key]: val } : m);
    onChange(next);
  };
  const remove = (idx) => onChange(items.filter((_, i) => i !== idx));
  const move = (idx, dir) => {
    const j = idx + dir;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[idx], next[j]] = [next[j], next[idx]];
    onChange(next);
  };
  const addImage = () => onChange([...items, { kind: 'image', src: '', alt: '', caption: '' }]);
  const addYoutube = () => onChange([...items, { kind: 'youtube', src: '', alt: '', caption: '' }]);

  const onUpload = (idx, file) => {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { toast.error('ไฟล์ใหญ่เกิน 4MB'); return; }
    const reader = new FileReader();
    reader.onload = (e) => update(idx, 'src', String(e.target?.result || ''));
    reader.readAsDataURL(file);
  };

  return (
    <div className="mt-4 border-t border-neutral-200 pt-3 space-y-2"
         data-testid={prefix}>
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="text-xs font-mono uppercase tracking-wider text-neutral-700">
          📣 Media Gallery ({items.length}) — ภาพและวิดีโอ auto-rotate ภายใน slide นี้
        </div>
        <div className="flex gap-2">
          <button onClick={addImage}
                  data-testid={`${prefix}-add-image`}
                  className="px-3 py-1.5 text-xs font-mono uppercase border border-neutral-900 rounded-full hover:bg-neutral-900 hover:text-white">
            + Image
          </button>
          <button onClick={addYoutube}
                  data-testid={`${prefix}-add-youtube`}
                  className="px-3 py-1.5 text-xs font-mono uppercase border border-red-600 text-red-600 rounded-full hover:bg-red-600 hover:text-white">
            + YouTube
          </button>
        </div>
      </div>

      {items.length === 0 && (
        <div className="text-xs text-neutral-500 italic py-2">
          ยังไม่มี media — ใช้ Cover image ด้านบนเป็น fallback (ดูปกติ)
        </div>
      )}

      {items.map((m, i) => {
        const ytId = m.kind === 'youtube' ? youtubeId(m.src) : '';
        return (
          <div key={i} className="grid grid-cols-12 gap-2 items-start p-2 border border-neutral-200 rounded bg-neutral-50"
               data-testid={`${prefix}-item-${i}`}>
            <div className="col-span-12 md:col-span-1 flex md:flex-col items-center gap-1">
              <span className={`text-[10px] font-mono px-2 py-0.5 rounded
                                ${m.kind === 'youtube' ? 'bg-red-100 text-red-700' : 'bg-neutral-200 text-neutral-700'}`}>
                {m.kind === 'youtube' ? 'YT' : 'IMG'}
              </span>
              <button onClick={() => move(i, -1)} disabled={i === 0}
                      data-testid={`${prefix}-up-${i}`}
                      className="text-xs px-1 disabled:opacity-30">▲</button>
              <button onClick={() => move(i, 1)} disabled={i === items.length - 1}
                      data-testid={`${prefix}-down-${i}`}
                      className="text-xs px-1 disabled:opacity-30">▼</button>
            </div>
            <div className="col-span-12 md:col-span-7 space-y-1">
              <input value={m.src || ''}
                     onChange={e => update(i, 'src', e.target.value)}
                     placeholder={m.kind === 'youtube'
                                  ? 'https://www.youtube.com/watch?v=...   (หรือใส่ video id)'
                                  : 'https://... หรือ data:image/...;base64,...'}
                     data-testid={`${prefix}-src-${i}`}
                     className="w-full border border-neutral-300 rounded px-2 py-1 text-xs font-mono"/>
              <input value={m.caption || ''}
                     onChange={e => update(i, 'caption', e.target.value)}
                     placeholder="คำบรรยายภาพ (ไม่บังคับ)"
                     data-testid={`${prefix}-caption-${i}`}
                     className="w-full border border-neutral-300 rounded px-2 py-1 text-xs"/>
              {m.kind === 'image' && (
                <label className="inline-flex text-[10px] font-mono uppercase border border-neutral-400 rounded px-2 py-1 cursor-pointer hover:bg-neutral-900 hover:text-white">
                  ↑ Upload (≤ 4MB)
                  <input type="file" accept="image/*" hidden
                         onChange={e => onUpload(i, e.target.files?.[0])}
                         data-testid={`${prefix}-upload-${i}`}/>
                </label>
              )}
              {m.kind === 'youtube' && m.src && !ytId && (
                <div className="text-[10px] text-red-600">⚠ URL/ID ไม่ valid — ใส่ลิงก์ YouTube ที่ถูกต้อง</div>
              )}
            </div>
            <div className="col-span-12 md:col-span-3">
              {m.kind === 'image' && m.src && (
                <img src={m.src} alt="preview"
                     data-testid={`${prefix}-preview-${i}`}
                     className="w-full aspect-video object-cover rounded border border-neutral-200"/>
              )}
              {m.kind === 'youtube' && ytId && (
                <img src={`https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`} alt="yt preview"
                     data-testid={`${prefix}-yt-thumb-${i}`}
                     className="w-full aspect-video object-cover rounded border border-red-200"/>
              )}
              {(!m.src || (m.kind === 'youtube' && !ytId)) && (
                <div className="w-full aspect-video border-2 border-dashed border-neutral-300 rounded
                                flex items-center justify-center text-[10px] text-neutral-400">
                  no preview
                </div>
              )}
            </div>
            <div className="col-span-12 md:col-span-1 flex justify-end">
              <button onClick={() => remove(i)}
                      data-testid={`${prefix}-remove-${i}`}
                      title="Remove"
                      className="text-xs px-2 py-1 text-red-600 hover:bg-red-50 rounded">✕</button>
            </div>
          </div>
        );
      })}
    </div>
  );
};



const SectionEditor = ({ data, on, prefix }) => (
  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
    <Field label="Eyebrow" value={data.eyebrow} on={v => on('eyebrow', v)} testid={`${prefix}-eyebrow`}/>
    <Field label="Heading (main)" value={data.heading} on={v => on('heading', v)} testid={`${prefix}-heading`}/>
    <Field label="Heading accent (italic word)" value={data.accent} on={v => on('accent', v)} testid={`${prefix}-accent`}/>
    <Field label="CTA label" value={data.cta_label} on={v => on('cta_label', v)} testid={`${prefix}-cta-label`}/>
    <div className="md:col-span-2">
      <Label>Lede / paragraph</Label>
      <textarea value={data.lede} rows={3} onChange={e => on('lede', e.target.value)}
                data-testid={`${prefix}-lede`}
                className="w-full border border-neutral-300 rounded px-3 py-2 text-sm"/>
    </div>
    <Field label="CTA path" value={data.cta_path} on={v => on('cta_path', v)} testid={`${prefix}-cta-path`}/>
  </div>
);

const Card = ({ title, action, children }) => (
  <div className="bg-white border border-neutral-200 rounded-lg p-5">
    <div className="flex items-center justify-between mb-3">
      <h2 className="text-xs font-mono uppercase tracking-widest text-red-600">{title}</h2>
      {action}
    </div>
    {children}
  </div>
);

const Label = ({ children }) => (
  <label className="block text-xs font-mono uppercase tracking-widest text-neutral-700 mb-1">{children}</label>
);

const Field = ({ label, value, on, type, testid }) => (
  <div>
    <Label>{label}</Label>
    <input value={value || ''} type={type || 'text'} onChange={e => on(e.target.value)}
           data-testid={testid}
           className="w-full border border-neutral-300 rounded px-3 py-1.5 text-sm"/>
  </div>
);

const IconBtn = ({ children, onClick, disabled, danger, testid }) => (
  <button onClick={onClick} disabled={disabled} data-testid={testid}
          className={`w-7 h-7 flex items-center justify-center rounded text-xs ${
            danger ? 'border border-red-300 text-red-600 hover:bg-red-50'
                   : 'border border-neutral-300 hover:bg-neutral-100'
          } disabled:opacity-30 disabled:cursor-not-allowed`}>
    {children}
  </button>
);

export default CmsLandingPage;
