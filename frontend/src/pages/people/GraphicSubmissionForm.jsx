import React, { useEffect, useState } from 'react';
import {
  CheckCircle2, ExternalLink, Film, Loader2, Plus, Save, Send, Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  STATUS_META, cwErrMsg, extractYoutubeId, formatThaiDateTime,
  isValidHttpUrl, saveMySubmission,
} from '@/pages/people/courseworkApi';
import GroupMembersField, { seedMembers } from '@/pages/people/GroupMembersField';

const DEFAULT_WORKS = () => ([
  {
    code: 'S1',
    title: 'Brand Board',
    hint: 'โลโก้ · พาเลตสี + HEX · ฟอนต์ · สัญลักษณ์/ลาย/วัสดุ + มุมสีคู่แข่ง 2–3 เจ้า',
    youtube_url: '',
    description: '',
    custom: false,
  },
  {
    code: 'S2',
    title: 'Packaging ก่อน / หลัง',
    hint: 'วางเทียบเดิมกับใหม่ให้เห็นจุดเปลี่ยน',
    youtube_url: '',
    description: '',
    custom: false,
  },
  {
    code: 'S3',
    title: 'Key Visual',
    hint: 'โปสเตอร์หรือแบนเนอร์ที่เล่าเรื่องจบในชิ้นเดียว',
    youtube_url: '',
    description: '',
    custom: false,
  },
  {
    code: 'S4',
    title: 'สัญลักษณ์ 3 ชิ้น',
    hint: 'ไอคอน/ป้าย ไม่มีตัวหนังสือ แต่ดูเข้าใจและดูออกว่าเป็นแบรนด์เรา',
    youtube_url: '',
    description: '',
    custom: false,
  },
  {
    code: 'S5',
    title: 'สื่อใช้งานจริง',
    hint: 'เทมเพลตสไลด์ (ปก+2หน้า) / โพสต์โซเชียล 3 โพสต์ / backdrop + ป้ายหน้าร้าน',
    youtube_url: '',
    description: '',
    custom: false,
  },
  {
    code: 'CLIP',
    title: 'คลิป Motion Graphic (15–30 วิ)',
    hint: '9:16 หรือ 16:9 · ทรานซิชันลงบีต ≥ 4 จุด · SFX ≥ 3 จุด · ใช้โลโก้/สีชุดเดียวกัน',
    youtube_url: '',
    description: '',
    custom: false,
  },
]);

const mergeWorks = (savedWorks, legacyYoutubeUrl = '') => {
  const defaults = DEFAULT_WORKS();
  if (!Array.isArray(savedWorks) || savedWorks.length === 0) {
    if (legacyYoutubeUrl) {
      defaults[defaults.length - 1].youtube_url = legacyYoutubeUrl;
    }
    return defaults;
  }
  const byCode = new Map(savedWorks.filter((w) => w && w.code).map((w) => [w.code, w]));
  const merged = defaults.map((d) => ({ ...d, ...(byCode.get(d.code) || {}), custom: false }));
  const defaultCodes = new Set(defaults.map((d) => d.code));
  const extras = savedWorks
    .filter((w) => w && !defaultCodes.has(w.code))
    .map((w, i) => ({
      code: w.code || `EX${i + 1}`,
      title: w.title || 'ชิ้นงานเพิ่มเติม',
      hint: '',
      youtube_url: w.youtube_url || '',
      description: w.description || '',
      custom: true,
    }));
  return [...merged, ...extras];
};

const EMPTY_PAYLOAD = (user) => ({
  members: seedMembers(null, user),
  brand_type: 'B',
  brand_name: '',
  goal_from: '',
  goal_to: '',
  works: DEFAULT_WORKS(),
  clip_credits: '',
});

/** Graphic for Marketing: per-work YouTube link + separate description + Group members + Brand Goal. */
export default function GraphicSubmissionForm({ course, initialSub, user, token, onSaved }) {
  const [section, setSection] = useState(initialSub?.section || '');
  const [p, setP] = useState(() => EMPTY_PAYLOAD(user));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const base = EMPTY_PAYLOAD(user);
    if (initialSub) {
      setSection(initialSub.section || '');
      const inc = initialSub.payload || {};
      setP({
        ...base,
        ...inc,
        members: seedMembers(initialSub, user),
        works: mergeWorks(inc.works, inc.youtube_url),
      });
    } else {
      setP(base);
    }
  }, [initialSub, user]);

  const isLocked = initialSub?.status === 'graded';
  const members = p.members || [];
  const lead = members[0] || { student_id: '', name: '' };
  const works = p.works || DEFAULT_WORKS();

  const updateWork = (idx, patch) => {
    const next = [...works];
    next[idx] = { ...next[idx], ...patch };
    setP({ ...p, works: next });
  };

  const addExtraWork = () => {
    const nextIdx = works.filter((w) => w.custom).length + 1;
    setP({
      ...p,
      works: [
        ...works,
        { code: `EX${nextIdx}`, title: `ชิ้นงานเพิ่มเติม ${nextIdx}`, hint: '', youtube_url: '', description: '', custom: true },
      ],
    });
  };

  const removeExtraWork = (idx) => {
    setP({ ...p, works: works.filter((_, i) => i !== idx) });
  };

  const hasBrandGoal = Boolean(p.brand_name?.trim() && p.goal_from?.trim() && p.goal_to?.trim());
  const coreWorks = works.slice(0, 6);
  const ytDoneCount = coreWorks.filter((w) => extractYoutubeId(w.youtube_url) || isValidHttpUrl(w.youtube_url)).length;
  const descDoneCount = coreWorks.filter((w) => Boolean(w.description?.trim())).length;
  const hasCredits = Boolean(p.clip_credits?.trim());

  const persist = async (action) => {
    const validMembers = members.filter((m) => m.student_id?.trim() || m.name?.trim());
    if (action === 'submit') {
      if (!lead.student_id?.trim() || !lead.name?.trim()) {
        toast.error('กรุณากรอกรหัสนิสิตและชื่อ-นามสกุลสมาชิกคนที่ 1');
        return;
      }
      if (!hasBrandGoal) {
        toast.error('กรุณากรอกชื่อแบรนด์และประโยค "จาก ___ ไป ___"');
        return;
      }
      if (ytDoneCount === 0) {
        toast.error('กรุณาแนบลิงก์ YouTube อย่างน้อย 1 ชิ้นงาน');
        return;
      }
    }
    setSaving(true);
    try {
      const cleanedMembers = validMembers.length ? validMembers : [lead];
      const res = await saveMySubmission(course.slug, {
        action,
        student_id: (lead.student_id || '').trim(),
        student_name: (lead.name || '').trim(),
        section: section.trim(),
        payload: { ...p, members: cleanedMembers },
      }, token);
      toast.success(action === 'submit' ? 'ส่งงานเรียบร้อยแล้ว!' : 'บันทึกแบบร่างแล้ว');
      onSaved?.(res.submission);
    } catch (e) {
      toast.error(cwErrMsg(e, 'บันทึกไม่สำเร็จ'));
    } finally {
      setSaving(false);
    }
  };

  const statusMeta = initialSub ? STATUS_META[initialSub.status] : null;

  return (
    <div style={{ display: 'grid', gap: 18 }} data-testid="graphic-submission-form">
      {initialSub?.status === 'graded' && (
        <div className="cw-panel" style={{ borderColor: '#2563EB', background: '#EFF6FF', marginBottom: 0 }}>
          <span className="cw-pill cw-pill--blue">ตรวจให้คะแนนแล้ว</span>
          <h3 style={{ margin: '8px 0 4px', fontSize: 22 }}>
            คะแนนสุทธิ {initialSub.final_score}/100 · เกรด {initialSub.grade}
          </h3>
          {initialSub.feedback && <p style={{ margin: '6px 0 0' }}><strong>ความเห็นอาจารย์:</strong> {initialSub.feedback}</p>}
        </div>
      )}

      {initialSub?.status === 'revision_requested' && (
        <div className="cw-panel" style={{ borderColor: '#D97706', background: '#FFFBEB', marginBottom: 0 }}>
          <span className="cw-pill cw-pill--amber">อาจารย์ส่งกลับให้แก้ไข</span>
          {initialSub.feedback && <p style={{ margin: '6px 0 0' }}>{initialSub.feedback}</p>}
        </div>
      )}

      {/* Card 1: Group Members + Brand Goal */}
      <section className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 14 }}>
        <h3 style={{ margin: 0 }}>1. รายชื่อผู้ส่งงาน / สมาชิกกลุ่ม + เป้าหมายแบรนด์</h3>
        <GroupMembersField
          members={members}
          onChange={(next) => setP({ ...p, members: next })}
          maxMembers={course.max_group_size > 1 ? course.max_group_size : 6}
          locked={isLocked}
          section={section}
          onSectionChange={setSection}
          rolePlaceholder="บทบาท / ชิ้นงานที่รับผิดชอบ (ถ้ามี)"
        />

        <div className="cw-two" style={{ paddingTop: 10, borderTop: '1px solid var(--rule)' }}>
          <div className="cw-field">
            <span className="cw-label">ประเภทแบรนด์</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {[
                { id: 'A', label: 'ก. ธุรกิจจริง' },
                { id: 'B', label: 'ข. แบรนด์ดัง' },
                { id: 'C', label: 'ค. แบรนด์สมมติ' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={isLocked}
                  onClick={() => setP({ ...p, brand_type: opt.id })}
                  className={`cw-pill ${p.brand_type === opt.id ? 'cw-pill--dark' : 'cw-pill--neutral'}`}
                  style={{ border: 0, cursor: 'pointer', padding: '7px 12px', fontSize: 13 }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <label className="cw-field">
            <span className="cw-label">ชื่อแบรนด์ *</span>
            <input className="cw-input" disabled={isLocked} value={p.brand_name}
                   onChange={(e) => setP({ ...p, brand_name: e.target.value })}
                   placeholder="เช่น ยาดมหงส์ไทย / ร้านขนมบ้านยาย" data-testid="gf-brand-name" />
          </label>
        </div>

        <div className="cw-two">
          <label className="cw-field">
            <span className="cw-label">ภาพจำเดิม (จาก...) *</span>
            <input className="cw-input" disabled={isLocked} value={p.goal_from}
                   onChange={(e) => setP({ ...p, goal_from: e.target.value })}
                   placeholder="เช่น ถูก เชย ของบ้านยาย" data-testid="gf-goal-from" />
          </label>
          <label className="cw-field">
            <span className="cw-label">ภาพจำใหม่ (ไป...) *</span>
            <input className="cw-input" disabled={isLocked} value={p.goal_to}
                   onChange={(e) => setP({ ...p, goal_to: e.target.value })}
                   placeholder="เช่น ของฝากดีไซน์ทันสมัย" data-testid="gf-goal-to" />
          </label>
        </div>

        <div className="cw-goal-preview" style={{ marginTop: 0 }} data-testid="gf-goal-preview">
          <div style={{ fontSize: 11, letterSpacing: '.08em', opacity: 0.72, marginBottom: 4 }}>
            ประโยคตรวจงาน · PERCEPTION SHIFT STATEMENT
          </div>
          <div className="serif" style={{ fontSize: 19 }}>
            {p.brand_name || '[ชื่อแบรนด์]'}: จาก “{p.goal_from || '___'}” ไป “{p.goal_to || '___'}”
          </div>
        </div>
      </section>

      {/* Card 2: Each Work Item (YouTube Link + Separate Description) */}
      <section className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div>
            <h3 style={{ margin: '0 0 4px' }}>2. ส่งงานแต่ละชิ้นด้วยลิงก์ YouTube + คำบรรยายแยกทีละชิ้น</h3>
            <p className="cw-hint">
              อัปโหลดแต่ละชิ้นลง YouTube (แบบ <strong>Public</strong> หรือ <strong>Unlisted</strong>) แล้ววางลิงก์พร้อมคำบรรยาย 1–2 บรรทัดแยกตามชิ้นงาน
            </p>
          </div>
          <span className={`cw-pill ${ytDoneCount === 6 && descDoneCount === 6 ? 'cw-pill--green' : 'cw-pill--amber'}`}>
            ลิงก์ {ytDoneCount}/6 · คำบรรยาย {descDoneCount}/6
          </span>
        </div>

        <div style={{ display: 'grid', gap: 14 }}>
          {works.map((w, idx) => {
            const ytId = extractYoutubeId(w.youtube_url);
            const hasUrl = Boolean(ytId || isValidHttpUrl(w.youtube_url));
            const hasDesc = Boolean(w.description?.trim());
            const isComplete = hasUrl && hasDesc;
            return (
              <div
                key={`${w.code}-${idx}`}
                className={`cw-slot-card ${isComplete ? 'is-done' : ''}`}
                data-testid={`gf-work-card-${w.code}`}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: 1 }}>
                    <span className="cw-pill cw-pill--dark">{w.code}</span>
                    {w.custom && !isLocked ? (
                      <input
                        className="cw-input"
                        style={{ maxWidth: 260, padding: '5px 10px', fontWeight: 600 }}
                        value={w.title}
                        onChange={(e) => updateWork(idx, { title: e.target.value })}
                        placeholder="ชื่อชิ้นงาน"
                      />
                    ) : (
                      <strong style={{ fontSize: 15.5 }}>{w.title}</strong>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className={`cw-pill ${isComplete ? 'cw-pill--green' : hasUrl ? 'cw-pill--blue' : 'cw-pill--neutral'}`}>
                      {isComplete ? <><CheckCircle2 size={12} /> ครบแล้ว</> : hasUrl ? 'มีลิงก์แล้ว' : 'รอลิงก์'}
                    </span>
                    {w.custom && !isLocked && (
                      <button
                        type="button"
                        className="cw-btn cw-btn--quiet cw-btn--sm"
                        onClick={() => removeExtraWork(idx)}
                        title="ลบชิ้นงานนี้"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>

                {w.hint && <p className="cw-hint">{w.hint}</p>}

                <div className="cw-two" style={{ alignItems: 'start' }}>
                  <div style={{ display: 'grid', gap: 8 }}>
                    <label className="cw-field">
                      <span className="cw-label" style={{ fontSize: 12.5 }}>ลิงก์ YouTube ของชิ้นนี้ *</span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          type="url"
                          className="cw-input"
                          disabled={isLocked}
                          value={w.youtube_url || ''}
                          onChange={(e) => updateWork(idx, { youtube_url: e.target.value })}
                          placeholder="https://youtu.be/... หรือ https://www.youtube.com/watch?v=..."
                          data-testid={`gf-work-url-${w.code}`}
                        />
                        {hasUrl && (
                          <a href={w.youtube_url} target="_blank" rel="noopener noreferrer"
                             className="cw-btn cw-btn--quiet cw-btn--sm" title="เปิดดูในแท็บใหม่">
                            <ExternalLink size={14} />
                          </a>
                        )}
                      </div>
                    </label>

                    <label className="cw-field">
                      <span className="cw-label" style={{ fontSize: 12.5 }}>
                        คำบรรยาย {w.code} (ใช้ component ไหน เพื่อย้ายภาพจำไปทางไหน) *
                      </span>
                      <textarea
                        rows={3}
                        className="cw-textarea"
                        disabled={isLocked}
                        value={w.description || ''}
                        onChange={(e) => updateWork(idx, { description: e.target.value })}
                        placeholder={`อธิบายแนวคิดและ component ของชิ้น ${w.code}...`}
                        data-testid={`gf-work-desc-${w.code}`}
                      />
                    </label>
                  </div>

                  <div>
                    {ytId ? (
                      <div className="cw-yt-wrap" style={{ marginTop: 0 }} data-testid={`gf-work-yt-${w.code}`}>
                        <iframe
                          loading="lazy"
                          src={`https://www.youtube.com/embed/${ytId}`}
                          title={`พรีวิว ${w.code}`}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                          allowFullScreen
                        />
                      </div>
                    ) : (
                      <div style={{
                        minHeight: 136,
                        borderRadius: 12,
                        border: '1px dashed rgba(10,10,10,0.18)',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6,
                        padding: 14,
                        color: 'var(--ink-3)',
                        background: '#fff',
                        textAlign: 'center',
                        fontSize: 12.5,
                      }}>
                        <Film size={22} />
                        <span>วางลิงก์ YouTube ของ {w.code} เพื่อดูพรีวิว</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {!isLocked && (
          <div>
            <button type="button" className="cw-btn cw-btn--quiet cw-btn--sm" onClick={addExtraWork} data-testid="gf-add-work-btn">
              <Plus size={14} /> เพิ่มชิ้นงาน (ลิงก์ YouTube + คำบรรยาย)
            </button>
          </div>
        )}
      </section>

      {/* Card 3: Credits */}
      <section className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 10 }}>
        <h3 style={{ margin: 0 }}>3. เครดิตรวม (ต้นแบบ 2 คลิป · เพลง + BPM · AI ที่ใช้)</h3>
        <label className="cw-field">
          <span className="cw-label">ระบุเครดิตตามกติกา 1 บรรทัด (ลิงก์คลิปต้นแบบ 2 คลิป · ที่มาเพลง Suno/Open license + BPM · ชื่อ AI ที่ใช้กำกับ) *</span>
          <textarea
            rows={3}
            className="cw-textarea"
            disabled={isLocked}
            value={p.clip_credits || ''}
            onChange={(e) => setP({ ...p, clip_credits: e.target.value })}
            placeholder={'ต้นแบบ 2 คลิป: 1) https://...  2) https://...\nเพลง: Suno AI (124 BPM) · AI: Antigravity / Claude Code + HyperFrames'}
            data-testid="gf-clip-credits"
          />
        </label>
      </section>

      {/* Sticky Bar */}
      <div className="cw-sticky-bar">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {statusMeta && <span className={`cw-pill cw-pill--${statusMeta.tone}`}>{statusMeta.label}</span>}
          <span className={`cw-pill ${hasBrandGoal ? 'cw-pill--green' : 'cw-pill--amber'}`}>
            {hasBrandGoal && <CheckCircle2 size={12} />} แบรนด์+เป้าหมาย
          </span>
          <span className={`cw-pill ${ytDoneCount === 6 ? 'cw-pill--green' : 'cw-pill--amber'}`}>
            ลิงก์ YouTube {ytDoneCount}/6
          </span>
          <span className={`cw-pill ${descDoneCount === 6 ? 'cw-pill--green' : 'cw-pill--amber'}`}>
            คำบรรยาย {descDoneCount}/6
          </span>
          <span className={`cw-pill ${hasCredits ? 'cw-pill--green' : 'cw-pill--amber'}`}>
            เครดิต
          </span>
          {initialSub?.submitted_at && (
            <span className="cw-hint">ส่งล่าสุด {formatThaiDateTime(initialSub.submitted_at)}</span>
          )}
        </div>

        {!isLocked && (
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="cw-btn cw-btn--quiet" disabled={saving}
                    onClick={() => persist('draft')} data-testid="gf-save-draft">
              <Save size={15} /> บันทึกแบบร่าง
            </button>
            <button type="button" className="cw-btn cw-btn--primary" disabled={saving}
                    onClick={() => persist('submit')} data-testid="gf-submit-btn">
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
              {initialSub?.status === 'submitted' ? 'อัปเดตงานที่ส่งแล้ว' : 'ส่งงาน'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
