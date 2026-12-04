import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3, ExternalLink, FileSpreadsheet, FolderOpen, Loader2, Save, Send, Video,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  STATUS_META, cwErrMsg, extractYoutubeId, formatThaiDateTime, isValidHttpUrl, saveMySubmission,
} from '@/pages/people/courseworkApi';
import GroupMembersField, { seedMembers } from '@/pages/people/GroupMembersField';

const computeYamaneMin = (popType, popSize) => {
  if (popType === 'finite') {
    const nPop = Number(popSize);
    if (Number.isFinite(nPop) && nPop > 0) {
      const calc = Math.ceil(nPop / (1 + nPop * 0.0025));
      return Math.max(1, Math.min(nPop, calc));
    }
  }
  return 400;
};

const EMPTY_PAYLOAD = (user) => ({
  members: seedMembers(null, user),
  research_topic: '',
  population_type: 'infinite',
  population_size: '',
  population_desc: '',
  qual_folder_url: '',
  qual_insights: '',
  survey_form_url: '',
  raw_responses_url: '',
  sample_collected: '',
  survey_notes: '',
  brand_study_url: '',
  conjoint_study_url: '',
  report_url: '',
  presentation_url: '',
  executive_summary: '',
});

/** Market Research Term Work: Qual Raw Data -> Quant Survey (Taro Yamane n>=400/500) + Brand Health & Conjoint + Online Presentation. */
export default function MarketResearchSubmissionForm({ course, initialSub, user, token, onSaved }) {
  const [section, setSection] = useState(initialSub?.section || '');
  const [p, setP] = useState(() => EMPTY_PAYLOAD(user));
  const [saving, setSaving] = useState('');

  useEffect(() => {
    if (initialSub) {
      setSection(initialSub.section || '');
      const ip = initialSub.payload || {};
      const base = EMPTY_PAYLOAD(user);
      setP({
        ...base,
        ...ip,
        members: seedMembers(initialSub, user),
      });
    } else {
      setSection('');
      setP(EMPTY_PAYLOAD(user));
    }
  }, [initialSub, user]);

  const isLocked = initialSub?.status === 'graded';

  const membersCount = Math.max(1, (p.members || []).filter((m) => m?.student_id || m?.name).length);
  const yamaneMin = useMemo(() => computeYamaneMin(p.population_type, p.population_size), [p.population_type, p.population_size]);
  const recN = Math.max(500, yamaneMin);
  const sampleN = Math.max(0, Number(p.sample_collected) || 0);
  const sampleOk = sampleN >= yamaneMin;
  const presYt = extractYoutubeId(p.presentation_url);

  const setField = (k, v) => setP((cur) => ({ ...cur, [k]: v }));

  const handleSave = async (action) => {
    const cleanMembers = (p.members || [])
      .map((m) => ({
        student_id: (m.student_id || '').trim(),
        name: (m.name || '').trim(),
        role: (m.role || '').trim(),
      }))
      .filter((m) => m.student_id || m.name || m.role);
    const lead = cleanMembers[0] || {};
    const sid = lead.student_id || user?.student_id || '';
    const sname = lead.name || user?.fullName || user?.full_name || user?.email || '';

    if (cleanMembers.length === 0 || (!sid && !sname)) {
      toast.error('กรุณากรอกข้อมูลสมาชิกกลุ่มอย่างน้อย 1 คน (รหัสและชื่อ)');
      return;
    }
    if (action === 'submit' && (!lead.student_id || !lead.name)) {
      toast.error('กรุณากรอกรหัสนิสิตและชื่อ-นามสกุลสมาชิกคนที่ 1');
      return;
    }
    if (action === 'submit' && !String(p.research_topic || '').trim()) {
      toast.error('กรุณากรอกหัวข้อ/แบรนด์ที่ทำวิจัยก่อนส่ง');
      return;
    }

    setSaving(action);
    try {
      const res = await saveMySubmission(course.slug, {
        action,
        student_id: sid,
        student_name: sname,
        section: section.trim(),
        payload: { ...p, members: cleanMembers },
      }, token);
      onSaved?.(res.submission);
      toast.success(action === 'submit' ? 'ส่งงานกลุ่มเรียบร้อย (กลับมาอัปเดตเพิ่มได้)' : 'บันทึกร่างแล้ว');
    } catch (e) {
      toast.error(cwErrMsg(e, 'บันทึกงานไม่สำเร็จ'));
    } finally {
      setSaving('');
    }
  };

  const stMeta = STATUS_META[initialSub?.status || 'draft'] || STATUS_META.draft;

  return (
    <div data-testid="mr-submission-form" style={{ display: 'grid', gap: 16 }}>
      {/* Live Status + Taro Yamane KPI Strip */}
      <div className="cw-panel cw-panel-tint" style={{ marginBottom: 0, display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span className={`cw-pill cw-pill--${stMeta.tone}`}>{stMeta.label}</span>
            <span className="cw-pill cw-pill--neutral">สมาชิก {membersCount} คน</span>
            <span className={`cw-pill cw-pill--${sampleOk ? 'green' : 'amber'}`} data-testid="mr-yamane-pill">
              ตัวอย่าง {sampleN} / เกณฑ์ Yamane ≥ {yamaneMin} {sampleOk ? '✓ ผ่านเกณฑ์' : ''}
            </span>
            {initialSub?.submitted_at && (
              <span className="cw-hint">ส่งล่าสุด {formatThaiDateTime(initialSub.submitted_at)}</span>
            )}
          </div>
          {initialSub?.status === 'graded' && (
            <strong style={{ fontSize: 16, color: 'var(--brand-red)' }}>
              คะแนน: {initialSub.final_score}/100 ({initialSub.grade})
            </strong>
          )}
        </div>

        <div className="cw-quota-bar" style={{ margin: 0 }}>
          <div className="cw-quota-cell">
            <div className="cw-hint">เกณฑ์ Taro Yamane (±5%)</div>
            <strong style={{ fontSize: 18 }} data-testid="mr-yamane-min">{yamaneMin} คน</strong>
          </div>
          <div className="cw-quota-cell">
            <div className="cw-hint">เป้าแนะนำทำ Segment</div>
            <strong style={{ fontSize: 18 }}>{recN}+ คน</strong>
          </div>
          <div className={`cw-quota-cell ${sampleOk ? 'is-ok' : 'is-warn'}`}>
            <div className="cw-hint">เก็บข้อมูลได้จริง</div>
            <strong style={{ fontSize: 18 }}>{sampleN} คน</strong>
          </div>
          <div className={`cw-quota-cell ${(isValidHttpUrl(p.brand_study_url) && isValidHttpUrl(p.conjoint_study_url)) ? 'is-ok' : ''}`}>
            <div className="cw-hint">งานเฉพาะเรื่อง swumkt</div>
            <strong style={{ fontSize: 15 }}>
              Brand {isValidHttpUrl(p.brand_study_url) ? '✓' : '—'} · Conjoint {isValidHttpUrl(p.conjoint_study_url) ? '✓' : '—'}
            </strong>
          </div>
        </div>
      </div>

      {initialSub?.feedback && (
        <div className="cw-panel" style={{ borderLeft: '4px solid var(--brand-red)', background: '#FFFBFB', marginBottom: 0 }}>
          <strong style={{ fontSize: 13.5, color: 'var(--brand-red)' }}>ความเห็นจากอาจารย์</strong>
          <p style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{initialSub.feedback}</p>
        </div>
      )}

      {/* 1. Group Members & Topic */}
      <section className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 14 }}>
        <h3 style={{ margin: 0, fontSize: 18 }}>1. สมาชิกกลุ่ม หัวข้อวิจัย และขอบเขตประชากร (Population)</h3>
        <label className="cw-field">
          <span className="cw-label">หัวข้อ / แบรนด์ที่ทำวิจัย *</span>
          <input className="cw-input" disabled={isLocked} value={p.research_topic}
                 onChange={(e) => setField('research_topic', e.target.value)}
                 placeholder="เช่น พฤติกรรมและความภักดีต่อร้านกาแฟย่านอโศก / McDonald's" />
        </label>

        <label className="cw-field">
          <span className="cw-label">ขอบเขตประชากร (Population) ที่งานวิจัยใช้อธิบาย *</span>
          <input className="cw-input" disabled={isLocked} value={p.population_desc}
                 onChange={(e) => setField('population_desc', e.target.value)}
                 placeholder="เช่น นิสิตและคนทำงานในกรุงเทพฯ ที่ซื้อกาแฟอย่างน้อยสัปดาห์ละ 2 ครั้ง" />
        </label>

        <div className="cw-two" style={{ alignItems: 'end' }}>
          <div>
            <span className="cw-label">ลักษณะขนาดประชากร (สำหรับคำนวณ Taro Yamane)</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
              {[
                { id: 'infinite', label: 'Infinite / ไม่ทราบยอดแน่นอน (ขั้นต่ำ 400)' },
                { id: 'finite', label: 'Finite / ทราบจำนวนประชากร N แน่นอน' },
              ].map((opt) => (
                <button key={opt.id} type="button" disabled={isLocked}
                        data-testid={`mr-pop-${opt.id}`}
                        className={`cw-btn cw-btn--sm ${p.population_type === opt.id ? 'cw-btn--dark' : 'cw-btn--quiet'}`}
                        onClick={() => setField('population_type', opt.id)}>
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {p.population_type === 'finite' && (
            <label className="cw-field">
              <span className="cw-label">จำนวนประชากรทั้งหมด (N)</span>
              <input type="number" min={1} className="cw-input" disabled={isLocked} data-testid="mr-pop-size-input"
                     value={p.population_size}
                     onChange={(e) => setField('population_size', e.target.value)}
                     placeholder="เช่น 500, 1000, 30000" />
            </label>
          )}
        </div>

        <GroupMembersField
          members={p.members}
          onChange={(next) => setField('members', next)}
          maxMembers={course.max_group_size || 6}
          locked={isLocked}
          section={section}
          onSectionChange={setSection}
          rolePlaceholder="เช่น Qual + Google Form + Conjoint"
        />
      </section>

      {/* 2. Qual Raw Data -> AI Synthesis */}
      <section className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 12 }}>
        <div>
          <h3 style={{ margin: '0 0 4px', fontSize: 18 }}>2. กองข้อมูลดิบเชิงคุณภาพ &amp; Key Insights (ขั้นที่ 1)</h3>
          <p className="cw-hint" style={{ margin: 0 }}>
            รวมไฟล์สัมภาษณ์ เสียง รูป และบันทึกทั้งหมดไว้ในโฟลเดอร์ Google Drive (เปิด Public) ห้ามส่งแค่สรุปไฟล์เดียวเพื่อกันข้อมูลตกหล่น
          </p>
        </div>
        <label className="cw-field">
          <span className="cw-label"><FolderOpen size={14} style={{ display: 'inline', verticalAlign: '-2px' }} /> ลิงก์โฟลเดอร์ Google Drive ข้อมูลดิบเชิงคุณภาพ (Public) *</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <input className="cw-input" disabled={isLocked} value={p.qual_folder_url}
                   onChange={(e) => setField('qual_folder_url', e.target.value)}
                   placeholder="https://drive.google.com/drive/folders/..." />
            {isValidHttpUrl(p.qual_folder_url) && (
              <a href={p.qual_folder_url} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--quiet cw-btn--sm">
                <ExternalLink size={14} /> เปิดโฟลเดอร์
              </a>
            )}
          </div>
        </label>
        <label className="cw-field">
          <span className="cw-label">Key Insights รอบแรกที่สังเคราะห์ได้ (Behavior · Image · Segment · Journey · Competitor) *</span>
          <textarea rows={4} className="cw-textarea" disabled={isLocked} value={p.qual_insights}
                    onChange={(e) => setField('qual_insights', e.target.value)}
                    placeholder="สรุปประเด็นสำคัญจากข้อมูลดิบ (กำกับ AI ให้อ้างอิงเฉพาะไฟล์ในโปรเจกต์) เช่น คนเข้า McDonald's เพื่อมานั่งพัก/ทำงานมากกว่ากิน..." />
        </label>
      </section>

      {/* 3. Quantitative Google Form + Taro Yamane Data */}
      <section className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 12 }}>
        <div>
          <h3 style={{ margin: '0 0 4px', fontSize: 18 }}>3. แบบสอบถามเชิงปริมาณ (Google Form) &amp; การเก็บข้อมูลจริง</h3>
          <p className="cw-hint" style={{ margin: 0 }}>
            แปลง Insights เป็นคำถามเพื่อวัดว่า “จริงหรือไม่ และจริงแค่ไหน (%)” เก็บอย่างน้อย {yamaneMin} คน (แนะนำ {recN} คนเพื่อให้แยก Segment ได้)
          </p>
        </div>

        <div className="cw-two">
          <label className="cw-field">
            <span className="cw-label">ลิงก์แบบสอบถาม Google Form *</span>
            <input className="cw-input" disabled={isLocked} value={p.survey_form_url}
                   onChange={(e) => setField('survey_form_url', e.target.value)}
                   placeholder="https://forms.gle/... หรือ https://docs.google.com/forms/..." />
          </label>
          <label className="cw-field">
            <span className="cw-label"><FileSpreadsheet size={14} style={{ display: 'inline', verticalAlign: '-2px' }} /> ลิงก์ข้อมูลคำตอบดิบ (Google Sheet / CSV Public) *</span>
            <input className="cw-input" disabled={isLocked} value={p.raw_responses_url}
                   onChange={(e) => setField('raw_responses_url', e.target.value)}
                   placeholder="https://docs.google.com/spreadsheets/..." />
          </label>
        </div>

        <div className="cw-two">
          <label className="cw-field">
            <span className="cw-label">จำนวนผู้ตอบที่เก็บได้จริง (n) *</span>
            <input type="number" min={0} className="cw-input" disabled={isLocked} data-testid="mr-sample-collected-input"
                   value={p.sample_collected}
                   onChange={(e) => setField('sample_collected', e.target.value)}
                   placeholder={`ขั้นต่ำ ${yamaneMin} (แนะนำ ${recN})`} />
          </label>
          <label className="cw-field">
            <span className="cw-label">บันทึกการออกแบบฟอร์ม (วิธีแบ่งหน้า · ช่วงตัวเลข · การกระจายกลุ่ม)</span>
            <input className="cw-input" disabled={isLocked} value={p.survey_notes}
                   onChange={(e) => setField('survey_notes', e.target.value)}
                   placeholder="เช่น แบ่ง 4 หน้า, รายได้ถามช่วงละ 5,000, เก็บจริง 512 ชุด" />
          </label>
        </div>
      </section>

      {/* 4. Companion swumkt.org Tools + Report + Online Presentation */}
      <section className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div>
            <h3 style={{ margin: '0 0 4px', fontSize: 18 }}>4. งานเฉพาะเรื่อง (Brand Health + Conjoint) · รายงาน &amp; พรีเซนต์ออนไลน์</h3>
            <p className="cw-hint" style={{ margin: 0 }}>
              เมื่อทำแบบสอบถามหลักเสร็จแล้ว ให้สร้างการศึกษา Brand Health Check และ Conjoint Analysis บนเว็บ swumkt.org พร้อมแนบลิงก์
            </p>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <a href="/brand-equity" target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--quiet cw-btn--sm">
              <BarChart3 size={14} /> เปิด Brand Health
            </a>
            <a href="/conjoint" target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--quiet cw-btn--sm">
              <BarChart3 size={14} /> เปิด Conjoint
            </a>
          </div>
        </div>

        <div className="cw-two">
          <label className="cw-field">
            <span className="cw-label">ลิงก์การศึกษา Brand Health Check (swumkt.org)</span>
            <input className="cw-input" disabled={isLocked} value={p.brand_study_url}
                   onChange={(e) => setField('brand_study_url', e.target.value)}
                   placeholder="https://swumkt.org/brand-equity/..." />
          </label>
          <label className="cw-field">
            <span className="cw-label">ลิงก์การศึกษา Conjoint Analysis (swumkt.org)</span>
            <input className="cw-input" disabled={isLocked} value={p.conjoint_study_url}
                   onChange={(e) => setField('conjoint_study_url', e.target.value)}
                   placeholder="https://swumkt.org/conjoint/..." />
          </label>
        </div>

        <div className="cw-two">
          <label className="cw-field">
            <span className="cw-label">ลิงก์รายงาน / สไลด์สรุปผล (Google Drive PDF/Slides Public)</span>
            <input className="cw-input" disabled={isLocked} value={p.report_url}
                   onChange={(e) => setField('report_url', e.target.value)}
                   placeholder="https://drive.google.com/file/d/..." />
          </label>
          <label className="cw-field">
            <span className="cw-label"><Video size={14} style={{ display: 'inline', verticalAlign: '-2px' }} /> ลิงก์วิดีโอพรีเซนต์ออนไลน์ (YouTube / Google Drive Public)</span>
            <input className="cw-input" disabled={isLocked} value={p.presentation_url}
                   onChange={(e) => setField('presentation_url', e.target.value)}
                   placeholder="https://youtu.be/... หรือลิงก์ Drive" />
          </label>
        </div>

        {presYt && (
          <div className="cw-yt-wrap" style={{ maxWidth: 540, marginTop: 4 }}>
            <iframe src={`https://www.youtube.com/embed/${presYt}`} title="พรีวิวคลิปพรีเซนต์ Market Research" allowFullScreen />
          </div>
        )}

        <label className="cw-field">
          <span className="cw-label">Executive Summary · คอนเฟิร์มผลว่าจริงแค่ไหน (%) และธุรกิจ “ควรทำอะไร / ไม่ควรทำอะไร” *</span>
          <textarea rows={4} className="cw-textarea" disabled={isLocked} value={p.executive_summary}
                    onChange={(e) => setField('executive_summary', e.target.value)}
                    placeholder="สรุปตัวเลขสำคัญ (% ที่ยืนยันสมมติฐาน, Segment หลัก, ความต่างคู่แข่ง) พร้อมสิ่งที่แบรนด์ควรทำและไม่ควรทำ..." />
        </label>
      </section>

      {/* Save / Submit Actions */}
      <div className="cw-panel" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <span className="cw-hint">
          {isLocked
            ? 'อาจารย์ตรวจให้คะแนนแล้ว หากต้องการแก้ไขเพิ่มเติมกรุณาให้อาจารย์เปิดสถานะส่งแก้'
            : 'บันทึกร่างระหว่างเก็บข้อมูล 400–500 ชุดได้ แล้วกลับมาอัปเดตตัวเลข n และลิงก์พรีเซนต์ก่อนส่งจริง'}
        </span>
        {!isLocked && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button type="button" className="cw-btn cw-btn--quiet" disabled={Boolean(saving)}
                    onClick={() => handleSave('draft')} data-testid="mr-save-draft">
              {saving === 'draft' ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
              บันทึกร่าง
            </button>
            <button type="button" className="cw-btn cw-btn--primary" disabled={Boolean(saving)}
                    onClick={() => handleSave('submit')} data-testid="mr-submit-btn">
              {saving === 'submit' ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
              {initialSub?.status === 'submitted' ? 'อัปเดตงานกลุ่ม' : 'ส่งงานกลุ่ม'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
