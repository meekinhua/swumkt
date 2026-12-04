import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, ExternalLink, Globe, ImagePlus, Link2, Loader2, Save, Search, Send, Trash2, Users,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  STATUS_META, compressImageFile, cwErrMsg, formatThaiDateTime, isValidHttpUrl,
  resolveCourseworkMediaUrl, saveMySubmission, uploadCourseworkImage,
} from '@/pages/people/courseworkApi';

const PLATFORM_OPTIONS = [
  'TikTok', 'YouTube', 'Facebook', 'Instagram', 'LINE OA', 'Website / Blog', 'X / Threads',
];

const CONTENT_TYPE_OPTIONS = [
  { id: 'product_demo', label: 'Product Demo (ของใหม่/โชว์สรรพคุณ)' },
  { id: 'storytelling', label: 'Storytelling (ดึง Value ที่ถูกมองต่ำกว่าจริง)' },
  { id: 'tool_utility', label: 'Tool / Utility (เครื่องมือช่วยลูกค้า · Branding)' },
  { id: 'brand_publisher', label: 'Brand as Publisher (ผลิตคอนเทนต์ต่อเนื่อง)' },
  { id: 'crm', label: 'CRM / Personalization (ดูแลลูกค้าเก่าตามจังหวะ)' },
];

const WEEK_FOCUS_OPTIONS = [
  'ตั้งต้น & ทดสอบคอนเทนต์แรก',
  'Product Demo (Performance)',
  'Storytelling (แก้ Perception)',
  'Tool / Utility (Branding)',
  'Brand as Publisher (ต่อเนื่อง)',
  'CRM / Retargeting',
  'ปรับแก้หลังวัดผล (Correction)',
  'สรุปผลรวม & เทียบ Baseline',
];

const DEFAULT_WEEKS = () => (
  Array.from({ length: 8 }, (_, idx) => ({
    week: idx + 1,
    focus_type: '',
    what_done: '',
    objective: '',
    metric_images: [],
    metric_summary: '',
    interpretation: '',
    correction: '',
    evidence_url: '',
  }))
);

const mergeWeeks = (savedWeeks) => {
  const base = DEFAULT_WEEKS();
  if (!Array.isArray(savedWeeks)) return base;
  const byWeek = new Map(savedWeeks.filter((w) => w && w.week).map((w) => [Number(w.week), w]));
  return base.map((d) => {
    const found = byWeek.get(d.week);
    if (!found) return d;
    const rawImgs = Array.isArray(found.metric_images)
      ? found.metric_images
        .filter((im) => im && String(im.url || '').trim())
        .map((im) => ({ url: String(im.url).trim(), caption: im.caption || '' }))
      : [];
    return {
      ...d,
      ...found,
      week: d.week,
      metric_images: rawImgs,
      metric_summary: found.metric_summary || '',
    };
  });
};

const isWeekLogged = (w) => {
  if (!w || !String(w.what_done || '').trim()) return false;
  const hasImg = (w.metric_images || []).some((im) => String(im?.url || '').trim());
  const hasLegacyMetric = (w.metrics || []).some((m) => String(m?.name || '').trim() || String(m?.value || '').trim());
  return Boolean(
    String(w.objective || '').trim()
    || String(w.metric_summary || '').trim()
    || hasImg
    || String(w.interpretation || '').trim()
    || String(w.correction || '').trim()
    || hasLegacyMetric,
  );
};

const EMPTY_PAYLOAD = () => ({
  seo: {
    landing_url: '',
    keywords: '',
    google_rank: 'pending',
    seo_notes: '',
    proof_url: '',
  },
  project: {
    topic: '',
    baseline_mode: 'zero',
    baseline_detail: '',
    target_audience: '',
    platforms: [],
    channel_url: '',
    strategy_goal: 'hybrid',
    content_types: [],
  },
  weeks: DEFAULT_WEEKS(),
  peer_audit: {
    result_summary: '',
    root_cause: '',
    real_solution: '',
    verification_metrics: '',
    extra_url: '',
  },
});

/** Digital Marketing: SEO + Progressive 8-Week Log (flexible metrics) + Phase 2 Peer Case Audit. */
export default function DigitalMarketingSubmissionForm({
  course, initialSub, assignedPeerCase, user, token, onSaved,
}) {
  const [subTab, setSubTab] = useState('weeks');
  const [activeWeek, setActiveWeek] = useState(1);
  const [peerWeek, setPeerWeek] = useState(1);

  const [studentId, setStudentId] = useState(initialSub?.student_id || user?.student_id || '');
  const [studentName, setStudentName] = useState(initialSub?.student_name || user?.fullName || user?.full_name || '');
  const [section, setSection] = useState(initialSub?.section || '');
  const [p, setP] = useState(() => EMPTY_PAYLOAD());
  const [saving, setSaving] = useState('');
  const [uploadingImg, setUploadingImg] = useState(false);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (initialSub) {
      setStudentId(initialSub.student_id || user?.student_id || '');
      setStudentName(initialSub.student_name || user?.fullName || user?.full_name || '');
      setSection(initialSub.section || '');
      const ip = initialSub.payload || {};
      const base = EMPTY_PAYLOAD();
      setP({
        seo: { ...base.seo, ...(ip.seo || {}) },
        project: { ...base.project, ...(ip.project || {}) },
        weeks: mergeWeeks(ip.weeks),
        peer_audit: { ...base.peer_audit, ...(ip.peer_audit || {}) },
      });
    } else {
      setStudentId(user?.student_id || '');
      setStudentName(user?.fullName || user?.full_name || '');
      setSection('');
      setP(EMPTY_PAYLOAD());
    }
  }, [initialSub, user]);

  const isLocked = initialSub?.status === 'graded';

  const loggedSet = useMemo(() => {
    const s = new Set();
    (p.weeks || []).forEach((w) => {
      if (isWeekLogged(w)) s.add(w.week);
    });
    return s;
  }, [p.weeks]);

  const currentWeekObj = p.weeks.find((w) => w.week === activeWeek) || p.weeks[0];

  const updateSeo = (k, v) => setP((cur) => ({ ...cur, seo: { ...cur.seo, [k]: v } }));
  const updateProject = (k, v) => setP((cur) => ({ ...cur, project: { ...cur.project, [k]: v } }));
  const updatePeerAudit = (k, v) => setP((cur) => ({ ...cur, peer_audit: { ...cur.peer_audit, [k]: v } }));

  const toggleProjectList = (field, value) => {
    const curList = Array.isArray(p.project[field]) ? p.project[field] : [];
    const next = curList.includes(value)
      ? curList.filter((x) => x !== value)
      : [...curList, value];
    updateProject(field, next);
  };

  const updateWeekField = (weekNum, field, val) => {
    setP((cur) => ({
      ...cur,
      weeks: cur.weeks.map((w) => (w.week === weekNum ? { ...w, [field]: val } : w)),
    }));
  };

  const updateMetricImageCaption = (weekNum, idx, caption) => {
    setP((cur) => ({
      ...cur,
      weeks: cur.weeks.map((w) => {
        if (w.week !== weekNum) return w;
        const imgs = (w.metric_images || []).map((im, i) => (i === idx ? { ...im, caption } : im));
        return { ...w, metric_images: imgs };
      }),
    }));
  };

  const removeMetricImage = (weekNum, idx) => {
    setP((cur) => ({
      ...cur,
      weeks: cur.weeks.map((w) => {
        if (w.week !== weekNum) return w;
        return { ...w, metric_images: (w.metric_images || []).filter((_, i) => i !== idx) };
      }),
    }));
  };

  const handleUploadImageFiles = async (weekNum, fileList) => {
    const files = Array.from(fileList || []).filter((f) => f && f.type && f.type.startsWith('image/'));
    if (!files.length) return;
    const currentCount = (p.weeks.find((w) => w.week === weekNum)?.metric_images || []).length;
    const room = Math.max(0, 6 - currentCount);
    if (room === 0) {
      toast.error('แนบได้สูงสุดสัปดาห์ละ 6 รูป');
      return;
    }
    const batch = files.slice(0, room);
    setUploadingImg(true);
    try {
      const uploaded = [];
      for (const f of batch) {
        const dataUrl = await compressImageFile(f);
        const res = await uploadCourseworkImage(dataUrl, token);
        uploaded.push({ url: res.url, caption: '' });
      }
      setP((cur) => ({
        ...cur,
        weeks: cur.weeks.map((w) => (
          w.week === weekNum
            ? { ...w, metric_images: [...(w.metric_images || []), ...uploaded].slice(0, 6) }
            : w
        )),
      }));
      toast.success(`แนบรูป Metric แล้ว ${uploaded.length} รูป`);
    } catch (e) {
      toast.error(cwErrMsg(e, 'อัปโหลดรูปไม่สำเร็จ'));
    } finally {
      setUploadingImg(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleMetricPaste = (weekNum, e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imgFiles = [];
    for (let i = 0; i < items.length; i += 1) {
      if (items[i].type?.startsWith('image/')) {
        const f = items[i].getAsFile();
        if (f) imgFiles.push(f);
      }
    }
    if (imgFiles.length > 0) {
      e.preventDefault();
      handleUploadImageFiles(weekNum, imgFiles);
    }
  };

  const addExternalImageUrl = (weekNum) => {
    const u = urlDraft.trim();
    if (!isValidHttpUrl(u)) {
      toast.error('กรุณาวางลิงก์ http:// หรือ https:// ที่ถูกต้อง');
      return;
    }
    setP((cur) => ({
      ...cur,
      weeks: cur.weeks.map((w) => (
        w.week === weekNum
          ? { ...w, metric_images: [...(w.metric_images || []), { url: u, caption: '' }].slice(0, 6) }
          : w
      )),
    }));
    setUrlDraft('');
    setShowUrlInput(false);
  };

  const handleSave = async (action) => {
    if (!String(studentId || '').trim() || !String(studentName || '').trim()) {
      toast.error('กรุณากรอกรหัสนิสิตและชื่อ-นามสกุลผู้ส่ง');
      return;
    }
    const hasSeoUrl = isValidHttpUrl(p.seo.landing_url);
    const hasPeerAudit = Boolean(
      String(p.peer_audit.result_summary || '').trim() || String(p.peer_audit.root_cause || '').trim(),
    );
    if (action === 'submit' && !hasSeoUrl && loggedSet.size === 0 && !hasPeerAudit) {
      toast.error('กรุณากรอกอย่างน้อยงาน SEO หรือบันทึกปฏิบัติการอย่างน้อย 1 สัปดาห์ (หรือผลวิเคราะห์เคสเพื่อน) ก่อนกดส่ง');
      return;
    }

    setSaving(action);
    try {
      const cleanedWeeks = (p.weeks || []).map((w) => ({
        ...w,
        metric_images: (w.metric_images || [])
          .filter((im) => im && String(im.url || '').trim())
          .map((im) => ({ url: String(im.url).trim(), caption: String(im.caption || '').trim() })),
      }));
      const res = await saveMySubmission(course.slug, {
        action,
        student_id: studentId.trim(),
        student_name: studentName.trim(),
        section: section.trim(),
        payload: { ...p, weeks: cleanedWeeks },
      }, token);
      onSaved?.(res.submission);
      toast.success(
        action === 'submit'
          ? `ส่งงานแล้ว (${loggedSet.size}/8 สัปดาห์ — กลับมาเพิ่มสัปดาห์ถัดไปได้อีกจนปิดรับ)`
          : 'บันทึกร่างเรียบร้อยแล้ว',
      );
    } catch (e) {
      toast.error(cwErrMsg(e, 'บันทึกงานไม่สำเร็จ'));
    } finally {
      setSaving('');
    }
  };

  const stMeta = STATUS_META[initialSub?.status || 'draft'] || STATUS_META.draft;
  const hasSeoReady = isValidHttpUrl(p.seo.landing_url) && Boolean(String(p.seo.keywords || '').trim());
  const hasPeerReady = Boolean(
    String(p.peer_audit.result_summary || '').trim()
    && String(p.peer_audit.root_cause || '').trim()
    && String(p.peer_audit.real_solution || '').trim(),
  );

  const peerWeeks = useMemo(() => {
    if (!assignedPeerCase || !Array.isArray(assignedPeerCase.weeks)) return [];
    return assignedPeerCase.weeks;
  }, [assignedPeerCase]);

  const activePeerWeekObj = peerWeeks.find((w) => Number(w.week) === peerWeek) || peerWeeks[0] || null;

  return (
    <div data-testid="dm-submission-form">
      {/* Status Banner */}
      <div className="cw-panel cw-panel-tint" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span className={`cw-pill cw-pill--${stMeta.tone}`}>{stMeta.label}</span>
          <span className="cw-pill cw-pill--neutral">SEO: {hasSeoReady ? 'กรอกแล้ว' : 'ยังไม่ครบ'}</span>
          <span className="cw-pill cw-pill--dark">บันทึก 8 Week: {loggedSet.size}/8 สัปดาห์</span>
          <span className={`cw-pill cw-pill--${assignedPeerCase ? 'blue' : 'neutral'}`}>
            รอบ 2: {assignedPeerCase ? `ได้รับเคส ${assignedPeerCase.case_code}` : 'รออาจารย์แจกเคส'}
          </span>
          {initialSub?.submitted_at && (
            <span className="cw-hint">อัปเดตล่าสุด {formatThaiDateTime(initialSub.submitted_at)}</span>
          )}
        </div>
        {initialSub?.status === 'graded' && (
          <strong style={{ fontSize: 16, color: 'var(--brand-red)' }}>
            คะแนน: {initialSub.final_score}/100 ({initialSub.grade})
          </strong>
        )}
      </div>

      {initialSub?.feedback && (
        <div className="cw-panel" style={{ borderLeft: '4px solid var(--brand-red)', background: '#FFFBFB' }}>
          <strong style={{ fontSize: 13.5, color: 'var(--brand-red)' }}>ความเห็นจากอาจารย์</strong>
          <p style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{initialSub.feedback}</p>
        </div>
      )}

      {/* Individual Submitter Identity */}
      <section className="cw-panel">
        <h3 style={{ margin: '0 0 12px', fontSize: 18 }}>1. ข้อมูลผู้ส่ง (งานเดี่ยว)</h3>
        <div className="cw-three">
          <label className="cw-field">
            <span className="cw-label">รหัสนิสิต *</span>
            <input className="cw-input" value={studentId} onChange={(e) => setStudentId(e.target.value)} placeholder="เช่น 66109010123" />
          </label>
          <label className="cw-field">
            <span className="cw-label">ชื่อ-นามสกุล *</span>
            <input className="cw-input" value={studentName} onChange={(e) => setStudentName(e.target.value)} placeholder="ชื่อ-นามสกุลจริง" />
          </label>
          <label className="cw-field">
            <span className="cw-label">กลุ่มเรียน / Section</span>
            <input className="cw-input" value={section} onChange={(e) => setSection(e.target.value)} placeholder="เช่น B01 / เสาร์-อาทิตย์" />
          </label>
        </div>
      </section>

      {/* Sub-navigation across the 3 course deliverables */}
      <div className="cw-tabs" style={{ marginBottom: 16 }}>
        <button type="button" className={`cw-tab ${subTab === 'weeks' ? 'is-active' : ''}`}
                onClick={() => setSubTab('weeks')} data-testid="dm-subtab-weeks">
          งานที่ 2 · บันทึก 8 สัปดาห์ ({loggedSet.size}/8)
        </button>
        <button type="button" className={`cw-tab ${subTab === 'seo' ? 'is-active' : ''}`}
                onClick={() => setSubTab('seo')} data-testid="dm-subtab-seo">
          <Search size={15} /> งานที่ 1 · SEO {hasSeoReady ? '✓' : ''}
        </button>
        <button type="button" className={`cw-tab ${subTab === 'peer' ? 'is-active' : ''}`}
                onClick={() => setSubTab('peer')} data-testid="dm-subtab-peer">
          <Users size={15} /> รอบ 2 · วิเคราะห์เคสเพื่อน {hasPeerReady ? '✓' : ''}
        </button>
      </div>

      {/* ================= SUBTAB A: SEO ================= */}
      {subTab === 'seo' && (
        <section className="cw-panel" data-testid="dm-panel-seo" style={{ display: 'grid', gap: 14 }}>
          <div>
            <h3 style={{ margin: '0 0 4px', fontSize: 18 }}>งานที่ 1 · SEO (Landing Page + Target Keyword)</h3>
            <p className="cw-hint" style={{ margin: 0 }}>
              Google ต้องใช้เวลา Index อย่างน้อย 3–4 สัปดาห์ · ขั้นต่ำเสิร์ชชื่อแบรนด์/ร้านตรงๆ ต้องเจอ และควรดัน Target Keyword ให้ติดหน้า 1–3 (อย่างช้าไม่เกินหน้า 5)
            </p>
          </div>

          <div className="cw-two">
            <label className="cw-field">
              <span className="cw-label">URL ของ Landing Page *</span>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input className="cw-input" value={p.seo.landing_url}
                       onChange={(e) => updateSeo('landing_url', e.target.value)}
                       placeholder="https://..." />
                {isValidHttpUrl(p.seo.landing_url) && (
                  <a href={p.seo.landing_url} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--quiet cw-btn--sm">
                    <ExternalLink size={14} /> เปิด
                  </a>
                )}
              </div>
            </label>
            <label className="cw-field">
              <span className="cw-label">Target Keyword(s) ที่ใช้ดันอันดับ *</span>
              <input className="cw-input" value={p.seo.keywords}
                     onChange={(e) => updateSeo('keywords', e.target.value)}
                     placeholder="เช่น คลินิกกายภาพบำบัด รามคำแหง, ชื่อแบรนด์..." />
            </label>
          </div>

          <div className="cw-two">
            <label className="cw-field">
              <span className="cw-label">อันดับบน Google Search ล่าสุด (เมื่อค้นด้วย Target Keyword)</span>
              <select className="cw-select" value={p.seo.google_rank} onChange={(e) => updateSeo('google_rank', e.target.value)}>
                <option value="pending">กำลังรอ Google Index / ยังไม่เช็ก</option>
                <option value="page1">ติดหน้า 1 (อันดับ 1–10)</option>
                <option value="page2_3">ติดหน้า 2–3 (อันดับ 11–30)</option>
                <option value="page4_5">ติดหน้า 4–5 (อันดับ 31–50)</option>
                <option value="beyond_page5">เกินหน้า 5 / เจอเฉพาะชื่อแบรนด์ตรงๆ</option>
                <option value="not_indexed">ยังไม่ติดค้นหาเลย</option>
              </select>
            </label>
            <label className="cw-field">
              <span className="cw-label">ลิงก์ภาพหลักฐานผลการค้นหา / Search Console (Google Drive Public · Optional)</span>
              <input className="cw-input" value={p.seo.proof_url}
                     onChange={(e) => updateSeo('proof_url', e.target.value)}
                     placeholder="https://drive.google.com/..." />
            </label>
          </div>

          <label className="cw-field">
            <span className="cw-label">บันทึกสิ่งที่ปรับทำ SEO (On-page · Off-page / Backlink · Submit · แก้ Bounce Rate)</span>
            <textarea rows={3} className="cw-textarea" value={p.seo.seo_notes}
                      onChange={(e) => updateSeo('seo_notes', e.target.value)}
                      placeholder="เช่น ใส่ H1/Meta Description คำว่า ..., สมัคร Search Console, ขอ Backlink จาก ..., ปรับหน้า Landing ลด Bounce Rate" />
          </label>
        </section>
      )}

      {/* ================= SUBTAB B: SETUP + 8 WEEKS ================= */}
      {subTab === 'weeks' && (
        <div style={{ display: 'grid', gap: 16 }} data-testid="dm-panel-weeks">
          {/* Project Setup */}
          <section className="cw-panel" style={{ display: 'grid', gap: 14, marginBottom: 0 }}>
            <div>
              <h3 style={{ margin: '0 0 4px', fontSize: 18 }}>กรอบโครงงานตั้งต้น (Topic · Baseline · Target · Platform)</h3>
              <p className="cw-hint" style={{ margin: 0 }}>
                อาจารย์ดูการเติบโต (Growth) จากฐานเดิม · ถ้าต่อยอดจากช่อง/ร้านที่มีฐานเดิม ให้ระบุยอดเดิมไว้ชัดเจน
              </p>
            </div>

            <div className="cw-two">
              <label className="cw-field">
                <span className="cw-label">หัวข้อ / แบรนด์ / สินค้า / Personal Brand ที่ทำตลาด *</span>
                <input className="cw-input" value={p.project.topic}
                       onChange={(e) => updateProject('topic', e.target.value)}
                       placeholder="เช่น ร้านคุกกี้โฮมเมด / ช่อง TikTok รีวิว... / แพลตฟอร์ม..." />
              </label>
              <label className="cw-field">
                <span className="cw-label">จุดตั้งต้น (Baseline สำหรับเทียบ Growth)</span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {[
                    { id: 'zero', label: 'เริ่มใหม่จาก 0' },
                    { id: 'existing', label: 'ต่อยอดจากช่อง/กิจการเดิม (มีฐานเดิม)' },
                  ].map((opt) => (
                    <button key={opt.id} type="button"
                            className={`cw-btn cw-btn--sm ${p.project.baseline_mode === opt.id ? 'cw-btn--dark' : 'cw-btn--quiet'}`}
                            onClick={() => updateProject('baseline_mode', opt.id)}>
                      {opt.label}
                    </button>
                  ))}
                </div>
              </label>
            </div>

            {p.project.baseline_mode === 'existing' && (
              <label className="cw-field">
                <span className="cw-label">ตัวเลขฐานเดิมก่อนเริ่ม Week 1 (เพื่อวัดเฉพาะส่วนที่งอกเพิ่ม)</span>
                <input className="cw-input" value={p.project.baseline_detail}
                       onChange={(e) => updateProject('baseline_detail', e.target.value)}
                       placeholder="เช่น Followers เดิม 1,200 คน · ยอดขายเฉลี่ย 15 ชิ้น/สัปดาห์" />
              </label>
            )}

            <div className="cw-two">
              <label className="cw-field">
                <span className="cw-label">กลุ่มเป้าหมาย (Target Audience · วัย/Gen · ปัญหา) *</span>
                <input className="cw-input" value={p.project.target_audience}
                       onChange={(e) => updateProject('target_audience', e.target.value)}
                       placeholder="เช่น คนทำงาน Gen Y ย่านอโศก อายุ 25–35 ปี ที่ไม่มีเวลาทำอาหาร" />
              </label>
              <label className="cw-field">
                <span className="cw-label">ลิงก์ช่องทาง/เพจหลักที่ทำจริง (Optional)</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="cw-input" value={p.project.channel_url}
                         onChange={(e) => updateProject('channel_url', e.target.value)}
                         placeholder="https://www.tiktok.com/@... หรือลิงก์เพจ" />
                  {isValidHttpUrl(p.project.channel_url) && (
                    <a href={p.project.channel_url} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--quiet cw-btn--sm">
                      <Globe size={14} /> ดูช่อง
                    </a>
                  )}
                </div>
              </label>
            </div>

            <div>
              <span className="cw-label">Platform ที่เลือกใช้ (เลือกได้หลายอัน)</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {PLATFORM_OPTIONS.map((plat) => {
                  const active = (p.project.platforms || []).includes(plat);
                  return (
                    <button key={plat} type="button"
                            className={`cw-btn cw-btn--sm ${active ? 'cw-btn--dark' : 'cw-btn--quiet'}`}
                            onClick={() => toggleProjectList('platforms', plat)}>
                      {active ? `✓ ${plat}` : plat}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="cw-two">
              <div>
                <span className="cw-label">กลยุทธ์หลักที่เน้น (Value vs Engage)</span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                  {[
                    { id: 'present_value', label: 'Present Value (Performance / ขาย)' },
                    { id: 'engage', label: 'Engage (ตีซี้ / Future Sale)' },
                    { id: 'hybrid', label: 'ผสมทั้ง Value & Engage' },
                  ].map((g) => (
                    <button key={g.id} type="button"
                            className={`cw-btn cw-btn--sm ${p.project.strategy_goal === g.id ? 'cw-btn--primary' : 'cw-btn--quiet'}`}
                            onClick={() => updateProject('strategy_goal', g.id)}>
                      {g.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className="cw-label">วิธี Content Marketing / CRM ที่เลือกใช้</span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                  {CONTENT_TYPE_OPTIONS.map((ct) => {
                    const active = (p.project.content_types || []).includes(ct.id);
                    return (
                      <button key={ct.id} type="button"
                              className={`cw-btn cw-btn--sm ${active ? 'cw-btn--dark' : 'cw-btn--quiet'}`}
                              onClick={() => toggleProjectList('content_types', ct.id)}>
                        {active ? `✓ ${ct.label}` : ct.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* 8-Week Selector Strip + Editor */}
          <section className="cw-panel" style={{ display: 'grid', gap: 14, marginBottom: 0 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div>
                <h3 style={{ margin: '0 0 2px', fontSize: 18 }}>บันทึกปฏิบัติการรายสัปดาห์ (Week 1–8)</h3>
                <p className="cw-hint" style={{ margin: 0 }}>
                  ส่งเท่าที่ทำแล้วก่อนได้ แล้วค่อยกลับมากด Week ถัดไปเพื่อเพิ่มและกด “ส่งงาน” ใหม่ได้เรื่อยๆ
                </p>
              </div>
              <span className="cw-pill cw-pill--green">กรอกสมบูรณ์ {loggedSet.size} / 8 สัปดาห์</span>
            </div>

            {/* Week Tabs */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))', gap: 8 }}>
              {p.weeks.map((w) => {
                const done = loggedSet.has(w.week);
                const isCur = w.week === activeWeek;
                return (
                  <button key={w.week} type="button" data-testid={`dm-week-btn-${w.week}`}
                          onClick={() => setActiveWeek(w.week)}
                          className={`cw-btn cw-btn--sm ${isCur ? 'cw-btn--primary' : done ? 'cw-btn--dark' : 'cw-btn--quiet'}`}
                          style={{ justifyContent: 'center' }}>
                    {done ? '✓ ' : ''}Week {w.week}
                  </button>
                );
              })}
            </div>

            {/* Active Week Card */}
            {currentWeekObj && (
              <div className="cw-panel cw-panel-tint" style={{ display: 'grid', gap: 12, marginBottom: 0 }} data-testid="dm-active-week-card">
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="cw-pill cw-pill--dark">Week {currentWeekObj.week}</span>
                    <strong>{loggedSet.has(currentWeekObj.week) ? 'บันทึกแล้ว' : 'ยังไม่บันทึก (เลือกเติมได้)'}</strong>
                  </div>
                  <select className="cw-select" style={{ width: 'auto', minWidth: 220 }}
                          value={currentWeekObj.focus_type}
                          onChange={(e) => updateWeekField(currentWeekObj.week, 'focus_type', e.target.value)}>
                    <option value="">-- เลือกโฟกัสของสัปดาห์นี้ (Optional) --</option>
                    {WEEK_FOCUS_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </select>
                </div>

                <label className="cw-field">
                  <span className="cw-label">1. ทำอะไรไปใน Week {currentWeekObj.week}? *</span>
                  <textarea rows={2} className="cw-textarea" value={currentWeekObj.what_done}
                            onChange={(e) => updateWeekField(currentWeekObj.week, 'what_done', e.target.value)}
                            placeholder="เช่น ลงคลิป TikTok Product Demo 2 คลิป (เวลา 19:00 น.) และยิงทราฟฟิกเข้าหน้า Landing Page..." />
                </label>

                <label className="cw-field">
                  <span className="cw-label">2. จุดประสงค์ที่ทำคืออะไร? *</span>
                  <input className="cw-input" value={currentWeekObj.objective}
                         onChange={(e) => updateWeekField(currentWeekObj.week, 'objective', e.target.value)}
                         placeholder="เช่น ต้องการทดสอบ Hook 3 วิแรกเพื่อดึงกลุ่มเป้าหมายเข้าดูและทักแชต / ลด Bounce Rate" />
                </label>

                {/* Metric Screenshots Upload + Description */}
                <div
                  className="cw-panel"
                  style={{ marginBottom: 0, background: '#FFFFFF', display: 'grid', gap: 12 }}
                  onPaste={(e) => handleMetricPaste(currentWeekObj.week, e)}
                  data-testid="dm-metric-paste-zone"
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div>
                      <span className="cw-label" style={{ marginBottom: 2 }}>
                        3. แนบรูป Metric / กราฟ Dashboard ใน Week {currentWeekObj.week} (สูงสุด 6 รูป)
                      </span>
                      <div className="cw-hint" style={{ fontSize: 12 }}>
                        กดปุ่มเลือกรูปจากเครื่อง หรือคัดลอกภาพหน้าจอแล้วกด <strong>Ctrl+V</strong> วางในกล่องนี้ได้เลย (ระบบบีบอัดให้อัตโนมัติ)
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        style={{ display: 'none' }}
                        data-testid="dm-metric-upload-input"
                        onChange={(e) => handleUploadImageFiles(currentWeekObj.week, e.target.files)}
                      />
                      <button
                        type="button"
                        className="cw-btn cw-btn--dark cw-btn--sm"
                        disabled={uploadingImg}
                        data-testid="dm-metric-upload-btn"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        {uploadingImg ? <Loader2 size={14} className="animate-spin" /> : <ImagePlus size={14} />}
                        {uploadingImg ? 'กำลังอัปโหลด...' : '+ แนบรูป Metric'}
                      </button>
                      <button
                        type="button"
                        className="cw-btn cw-btn--quiet cw-btn--sm"
                        onClick={() => setShowUrlInput((v) => !v)}
                      >
                        <Link2 size={14} /> วางลิงก์รูป
                      </button>
                    </div>
                  </div>

                  {showUrlInput && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <input
                        className="cw-input"
                        style={{ flex: '1 1 220px' }}
                        value={urlDraft}
                        onChange={(e) => setUrlDraft(e.target.value)}
                        placeholder="https://drive.google.com/... หรือลิงก์รูปตรง"
                      />
                      <button type="button" className="cw-btn cw-btn--primary cw-btn--sm" onClick={() => addExternalImageUrl(currentWeekObj.week)}>
                        เพิ่มรูป
                      </button>
                    </div>
                  )}

                  {(currentWeekObj.metric_images || []).length === 0 ? (
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => !uploadingImg && fileInputRef.current?.click()}
                      onKeyDown={(e) => e.key === 'Enter' && fileInputRef.current?.click()}
                      style={{
                        border: '1.5px dashed rgba(10,10,10,0.22)',
                        borderRadius: 10,
                        padding: '18px 14px',
                        textAlign: 'center',
                        fontSize: 13,
                        color: 'var(--ink-3)',
                        background: '#FAF9F6',
                        cursor: 'pointer',
                      }}
                    >
                      ยังไม่มีรูป Metric · คลิกที่นี่เพื่อเลือกรูปแคปหน้าจอ TikTok Insight / GA4 / IG Insights / YouTube Studio หรือวาง Ctrl+V
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 10 }}>
                      {(currentWeekObj.metric_images || []).map((im, idx) => {
                        const resolved = resolveCourseworkMediaUrl(im.url);
                        const isInternalOrImg = resolved.includes('/api/coursework/images/') || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(resolved);
                        return (
                          <div key={`${im.url}-${idx}`} style={{ border: '1px solid var(--rule)', borderRadius: 10, padding: 8, background: '#FAF9F6', display: 'grid', gap: 6 }}>
                            <a href={resolved} target="_blank" rel="noopener noreferrer" style={{ display: 'block' }}>
                              {isInternalOrImg ? (
                                <img src={resolved} alt={im.caption || `Metric ${idx + 1}`} className="cw-thumb" />
                              ) : (
                                <div className="cw-thumb" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 8, fontSize: 12, textAlign: 'center', color: 'var(--ink-2)' }}>
                                  <ExternalLink size={14} style={{ marginRight: 4 }} /> เปิดดูรูป/ลิงก์
                                </div>
                              )}
                            </a>
                            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                              <input
                                className="cw-input"
                                style={{ fontSize: 12, padding: '6px 8px' }}
                                placeholder="คำอธิบายใต้รูป (เช่น TikTok W1)"
                                value={im.caption || ''}
                                onChange={(e) => updateMetricImageCaption(currentWeekObj.week, idx, e.target.value)}
                              />
                              <button
                                type="button"
                                className="cw-btn cw-btn--quiet cw-btn--sm"
                                title="ลบรูป"
                                onClick={() => removeMetricImage(currentWeekObj.week, idx)}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <label className="cw-field">
                    <span className="cw-label">คำบรรยาย Metric ที่แนบใน Week {currentWeekObj.week} (ตัวเลขสำคัญที่เห็นในรูป &amp; เลือกใช้วัดอะไร) *</span>
                    <textarea
                      rows={3}
                      className="cw-textarea"
                      data-testid="dm-metric-summary-input"
                      value={currentWeekObj.metric_summary || ''}
                      onChange={(e) => updateWeekField(currentWeekObj.week, 'metric_summary', e.target.value)}
                      placeholder="พิมพ์บรรยายตัวเลขจากรูปที่แนบ เช่น คลิป 1 ยอดวิว 1,420 (ฐานเดิม 120), 3-sec retention 44%, CTR เข้าหน้า Landing 1.2%, Bounce Rate 78%..."
                    />
                  </label>
                </div>

                <label className="cw-field">
                  <span className="cw-label">4. ตีความผลลัพธ์ของ Week {currentWeekObj.week} — ผลเป็นยังไง? ดูจาก Metric ตัวไหน? *</span>
                  <textarea rows={3} className="cw-textarea" value={currentWeekObj.interpretation}
                            onChange={(e) => updateWeekField(currentWeekObj.week, 'interpretation', e.target.value)}
                            placeholder="ระบุชัดๆ ว่าผลลัพธ์ดี/ไม่ดียังไง และชี้ไปที่ Metric ตัวไหนเป็นหลักฐาน (เช่น Watch Time อยู่ที่ 2.1 วิ และ CTR 0.4% แปลว่าอัลกอริทึมตัดยอดเพราะ Hook ไม่ดึงดูด/ไม่ตรง Target)..." />
                </label>

                <div className="cw-two">
                  <label className="cw-field">
                    <span className="cw-label">5. ปัญหาที่เจอ & แนวทาง Correction สัปดาห์ถัดไป</span>
                    <input className="cw-input" value={currentWeekObj.correction}
                           onChange={(e) => updateWeekField(currentWeekObj.week, 'correction', e.target.value)}
                           placeholder="เช่น เปลี่ยนรูปแบบจาก Demo เป็น Storytelling เจาะ Pain..." />
                  </label>
                  <label className="cw-field">
                    <span className="cw-label">ลิงก์แคปกราฟ Dashboard / โพสต์จริง (Optional Public URL)</span>
                    <input className="cw-input" value={currentWeekObj.evidence_url}
                           onChange={(e) => updateWeekField(currentWeekObj.week, 'evidence_url', e.target.value)}
                           placeholder="https://drive.google.com/... หรือลิงก์คลิป/โพสต์" />
                  </label>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================= SUBTAB C: PHASE 2 PEER AUDIT ================= */}
      {subTab === 'peer' && (
        <div style={{ display: 'grid', gap: 16 }} data-testid="dm-panel-peer">
          {!assignedPeerCase ? (
            <section className="cw-panel cw-panel-tint" style={{ display: 'flex', gap: 12, alignItems: 'flex-start', marginBottom: 0 }}>
              <AlertCircle size={22} color="#B45309" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <h3 style={{ margin: '0 0 6px', fontSize: 17 }}>รออาจารย์แจกเคสเพื่อน (รอบที่ 2)</h3>
                <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6, color: 'var(--ink-2)' }}>
                  ตอนนี้ให้ส่งงาน SEO และบันทึก 8 สัปดาห์ของตัวเองในรอบแรกให้เรียบร้อยก่อน เมื่ออาจารย์กดสุ่มแจกเคสเพื่อนแล้ว
                  ข้อมูล 8 สัปดาห์และ Metrics ของเคสที่คุณได้รับจะโผล่ขึ้นมาในหน้านี้ทันที เพื่อใช้เขียนวิเคราะห์ปัญหาและทางแก้จริง
                </p>
              </div>
            </section>
          ) : (
            <section className="cw-panel" style={{ display: 'grid', gap: 14, marginBottom: 0, borderColor: '#1D4ED8' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <span className="cw-pill cw-pill--blue">{assignedPeerCase.case_code}</span>
                  <h3 style={{ margin: '6px 0 2px', fontSize: 18 }}>เคสเพื่อนที่คุณได้รับเป็นโจทย์: {assignedPeerCase.author_label}</h3>
                  <p className="cw-hint" style={{ margin: 0 }}>
                    หัวข้อ: <strong>{assignedPeerCase.project?.topic || '-'}</strong> · Target: {assignedPeerCase.project?.target_audience || '-'} · บันทึกแล้ว {assignedPeerCase.weeks_logged || 0}/8 สัปดาห์
                  </p>
                </div>
              </div>

              <div className="cw-panel cw-panel-tint" style={{ marginBottom: 0, fontSize: 13.5, display: 'grid', gap: 6 }}>
                <div><strong>SEO:</strong> {assignedPeerCase.seo?.keywords || '-'} ({assignedPeerCase.seo?.google_rank || '-'}) ·{' '}
                  {isValidHttpUrl(assignedPeerCase.seo?.landing_url) ? (
                    <a href={assignedPeerCase.seo.landing_url} target="_blank" rel="noopener noreferrer">
                      {assignedPeerCase.seo.landing_url} <ExternalLink size={12} style={{ display: 'inline' }} />
                    </a>
                  ) : '-'}
                </div>
                <div><strong>Baseline:</strong> {assignedPeerCase.project?.baseline_mode === 'existing' ? assignedPeerCase.project?.baseline_detail : 'เริ่มจาก 0'}</div>
                <div><strong>Platforms & กลยุทธ์:</strong> {(assignedPeerCase.project?.platforms || []).join(', ') || '-'} · {assignedPeerCase.project?.strategy_goal || '-'}</div>
              </div>

              {peerWeeks.length > 0 && (
                <div style={{ display: 'grid', gap: 10 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {peerWeeks.map((pw) => {
                      const hasContent = isWeekLogged(pw);
                      return (
                        <button key={pw.week} type="button"
                                className={`cw-btn cw-btn--sm ${Number(pw.week) === Number(activePeerWeekObj?.week) ? 'cw-btn--dark' : 'cw-btn--quiet'}`}
                                onClick={() => setPeerWeek(Number(pw.week))}>
                          {hasContent ? '✓ ' : ''}Week {pw.week}
                        </button>
                      );
                    })}
                  </div>
                  {activePeerWeekObj && (
                    <div className="cw-panel" style={{ marginBottom: 0, background: '#FAF9F6', display: 'grid', gap: 8, fontSize: 13.5 }}>
                      <div><strong>Week {activePeerWeekObj.week} — ทำอะไร:</strong> {activePeerWeekObj.what_done || '-'}</div>
                      <div><strong>จุดประสงค์:</strong> {activePeerWeekObj.objective || '-'}</div>
                      <div><strong>Metrics ของเพื่อน:</strong>
                        {activePeerWeekObj.metric_summary && (
                          <div style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{activePeerWeekObj.metric_summary}</div>
                        )}
                        {(activePeerWeekObj.metric_images || []).filter((im) => im?.url).length > 0 && (
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8, marginTop: 6 }}>
                            {activePeerWeekObj.metric_images.filter((im) => im?.url).map((im, idx) => {
                              const resolved = resolveCourseworkMediaUrl(im.url);
                              return (
                                <a key={idx} href={resolved} target="_blank" rel="noopener noreferrer"
                                   style={{ display: 'grid', gap: 4, textDecoration: 'none', color: 'inherit' }}>
                                  <img src={resolved} alt={im.caption || `Peer Metric ${idx + 1}`} className="cw-thumb" />
                                  {im.caption && <span className="cw-hint" style={{ fontSize: 11.5 }}>{im.caption}</span>}
                                </a>
                              );
                            })}
                          </div>
                        )}
                        {(activePeerWeekObj.metrics || []).filter((m) => m?.name || m?.value).length > 0 && (
                          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                            {activePeerWeekObj.metrics.filter((m) => m?.name || m?.value).map((m, idx) => (
                              <li key={idx}><strong>{m.name}:</strong> {m.value} {m.note ? `(${m.note})` : ''}</li>
                            ))}
                          </ul>
                        )}
                        {!activePeerWeekObj.metric_summary
                          && !(activePeerWeekObj.metric_images || []).length
                          && !(activePeerWeekObj.metrics || []).length && ' -'}
                      </div>
                      <div><strong>ที่เพื่อนตีความไว้:</strong> {activePeerWeekObj.interpretation || '-'}</div>
                      {activePeerWeekObj.correction && <div><strong>Correction ที่เพื่อนลองปรับ:</strong> {activePeerWeekObj.correction}</div>}
                      {isValidHttpUrl(activePeerWeekObj.evidence_url) && (
                        <a href={activePeerWeekObj.evidence_url} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--quiet cw-btn--sm" style={{ justifySelf: 'start' }}>
                          <ExternalLink size={13} /> ดูหลักฐาน Week {activePeerWeekObj.week}
                        </a>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Peer Diagnosis Form */}
          <section className="cw-panel" style={{ display: 'grid', gap: 12, marginBottom: 0 }}>
            <h3 style={{ margin: 0, fontSize: 18 }}>คำตอบวิเคราะห์เคสเพื่อน (รอบที่ 2)</h3>
            <label className="cw-field">
              <span className="cw-label">1. สรุปว่าที่เพื่อนทำไป 8 สัปดาห์ ผลลัพธ์เป็นยังไง? (อ้างอิงจาก Metric ตัวไหนในเคส) *</span>
              <textarea rows={3} className="cw-textarea" value={p.peer_audit.result_summary}
                        onChange={(e) => updatePeerAudit('result_summary', e.target.value)}
                        placeholder="สรุปผลจริงเทียบ Baseline และชี้ให้เห็นว่า Metric ตัวไหนสะท้อนผลนั้น..." />
            </label>
            <label className="cw-field">
              <span className="cw-label">2. จริงๆ แล้วปัญหาที่แท้จริง (Root Cause) ของเคสนี้คืออะไร? *</span>
              <textarea rows={3} className="cw-textarea" value={p.peer_audit.root_cause}
                        onChange={(e) => updatePeerAudit('root_cause', e.target.value)}
                        placeholder="แยกแยะให้ออกระหว่างอาการ (เช่น ยอดขายไม่มี/คนดูน้อย) กับต้นตอจริง (เช่น ผิด Target / เลือก Platform ผิด Gen / ใช้ Content ผิดจุดประสงค์ / SEO ยังไม่ติด / Funnel รั่วตรง Landing Page Bounce Rate สูง)..." />
            </label>
            <label className="cw-field">
              <span className="cw-label">3. ควรแก้ปัญหาที่แก้จริงยังไง? (Action Plan ที่ทำได้จริง) *</span>
              <textarea rows={3} className="cw-textarea" value={p.peer_audit.real_solution}
                        onChange={(e) => updatePeerAudit('real_solution', e.target.value)}
                        placeholder="ระบุวิธีแก้ให้ตรงต้นตอจริง: ต้องปรับ Target, Platform, ประเภทคอนเทนต์ (Demo/Storytelling/Utility/Publisher/CRM) หรือหน้า Landing Page ยังไง..." />
            </label>
            <div className="cw-two">
              <label className="cw-field">
                <span className="cw-label">4. จะใช้อะไรวัด/พิสูจน์ว่าวิธีแก้ของคุณแก้ได้จริง?</span>
                <input className="cw-input" value={p.peer_audit.verification_metrics}
                       onChange={(e) => updatePeerAudit('verification_metrics', e.target.value)}
                       placeholder="เช่น วัด Retention 3 วิ เพิ่มจาก 20% เป็น 40%+ หรือ Bounce Rate ต่ำลง" />
              </label>
              <label className="cw-field">
                <span className="cw-label">ลิงก์เอกสาร/สไลด์วิเคราะห์เพิ่มเติม (Optional Public URL)</span>
                <input className="cw-input" value={p.peer_audit.extra_url}
                       onChange={(e) => updatePeerAudit('extra_url', e.target.value)}
                       placeholder="https://drive.google.com/..." />
              </label>
            </div>
          </section>
        </div>
      )}

      {/* Save / Submit Actions */}
      <div className="cw-panel" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginTop: 16 }}>
        <span className="cw-hint">
          {isLocked
            ? 'อาจารย์ตรวจให้คะแนนแล้ว หากต้องการแก้ไขเพิ่มเติมกรุณาให้อาจารย์เปิดสถานะส่งแก้'
            : 'ส่งแล้วสามารถกลับมาเพิ่มบันทึก Week ถัดไปหรือเพิ่มคำตอบรอบ 2 และกดส่งใหม่ได้ตลอด'}
        </span>
        {!isLocked && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button type="button" className="cw-btn cw-btn--quiet" disabled={Boolean(saving)}
                    onClick={() => handleSave('draft')} data-testid="dm-save-draft">
              {saving === 'draft' ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
              บันทึกร่าง
            </button>
            <button type="button" className="cw-btn cw-btn--primary" disabled={Boolean(saving)}
                    onClick={() => handleSave('submit')} data-testid="dm-submit-btn">
              {saving === 'submit' ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
              {initialSub?.status === 'submitted' ? 'อัปเดตงานที่ส่ง' : 'ส่งงาน (เท่าที่มี / เพิ่มทีหลังได้)'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
