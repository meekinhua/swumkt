import React, { useEffect, useState } from 'react';
import {
  CheckCircle2, ExternalLink, Loader2, Save, Send, ShieldAlert,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  STATUS_META, cwErrMsg, extractDriveFileId, formatThaiDateTime,
  isValidHttpUrl, saveMySubmission, zbs04Quota,
} from '@/pages/people/courseworkApi';
import GroupMembersField, { seedMembers } from '@/pages/people/GroupMembersField';

const EMPTY_PAYLOAD = (user) => ({
  members: seedMembers(null, user),
  topic_level: 'Product',
  topic_title: '',
  work_url: '',
  evidence_url: '',
  insight_text: '',
  raw_data_text: '',
});

/** Minimal URL + Text + Group Members submission form for ZBS04 Qual Research (1/2569). */
export default function Zbs04SubmissionForm({ course, initialSub, user, token, onSaved }) {
  const [section, setSection] = useState(initialSub?.section || '');
  const [p, setP] = useState(() => EMPTY_PAYLOAD(user));
  const [previewDrive, setPreviewDrive] = useState(false);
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
      });
    } else {
      setP(base);
    }
  }, [initialSub, user]);

  const isLocked = initialSub?.status === 'graded';
  const members = p.members || [];
  const lead = members[0] || { student_id: '', name: '' };
  const groupSize = Math.max(1, Math.min(5, members.length));
  const quota = zbs04Quota(groupSize);
  const workDriveId = extractDriveFileId(p.work_url);

  const filledMembers = members.filter((m) => m.student_id?.trim() || m.name?.trim());
  const hasMembers = filledMembers.length > 0 && Boolean(lead.student_id?.trim() && lead.name?.trim());
  const hasTopic = Boolean(p.topic_title?.trim());
  const hasWorkUrl = isValidHttpUrl(p.work_url);
  const hasEvidenceUrl = isValidHttpUrl(p.evidence_url);
  const hasInsight = Boolean(p.insight_text?.trim());
  const hasRawText = Boolean(p.raw_data_text?.trim());

  const persist = async (action) => {
    if (action === 'submit') {
      if (!hasMembers) {
        toast.error('กรุณากรอกรหัสและชื่อสมาชิกกลุ่ม (คนที่ 1)');
        return;
      }
      if (!hasTopic) {
        toast.error('กรุณากรอกชื่อหัวข้อวิจัย');
        return;
      }
      if (!hasWorkUrl && !hasRawText) {
        toast.error('กรุณาแนบลิงก์ Google Drive / PDF ของงาน หรือวางข้อมูลดิบแบบ Text');
        return;
      }
    }
    setSaving(true);
    try {
      const cleanedMembers = filledMembers.length ? filledMembers : [lead];
      const res = await saveMySubmission(course.slug, {
        action,
        student_id: (lead.student_id || '').trim(),
        student_name: (lead.name || '').trim(),
        section: section.trim(),
        payload: { ...p, group_size: groupSize, members: cleanedMembers },
      }, token);
      toast.success(action === 'submit' ? 'ส่งงานกลุ่ม ZBS04 เรียบร้อยแล้ว!' : 'บันทึกแบบร่างกลุ่มแล้ว');
      onSaved?.(res.submission);
    } catch (e) {
      toast.error(cwErrMsg(e, 'บันทึกไม่สำเร็จ'));
    } finally {
      setSaving(false);
    }
  };

  const statusMeta = initialSub ? STATUS_META[initialSub.status] : null;

  return (
    <div style={{ display: 'grid', gap: 18 }} data-testid="zbs04-submission-form">
      {initialSub?.status === 'graded' && (
        <div className="cw-panel" style={{ borderColor: '#2563EB', background: '#EFF6FF', marginBottom: 0 }}>
          <span className="cw-pill cw-pill--blue">ตรวจให้คะแนนแล้ว</span>
          <h3 style={{ margin: '8px 0 4px', fontSize: 22 }}>
            คะแนนสุทธิ {initialSub.final_score}/100 · เกรด {initialSub.grade}
          </h3>
          {initialSub.feedback && <p style={{ margin: '6px 0 0' }}><strong>ความเห็นอาจารย์:</strong> {initialSub.feedback}</p>}
        </div>
      )}

      {/* Card 1: Group Members, Quota, Topic */}
      <section className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 14 }}>
        <div>
          <h3 style={{ margin: '0 0 4px' }}>1. สมาชิกกลุ่ม (1–5 คน) และหัวข้อ</h3>
          <p className="cw-hint">ส่ง 1 ชุดต่อกลุ่ม · เลือกจำนวนสมาชิกหรือกดเพิ่มเพื่อนเพื่อเช็กโควต้าอัตโนมัติ</p>
        </div>

        <GroupMembersField
          members={members}
          onChange={(next) => setP({ ...p, members: next })}
          maxMembers={course.max_group_size || 5}
          locked={isLocked}
          showSizePills
          section={section}
          onSectionChange={setSection}
          rolePlaceholder="เช่น สัมภาษณ์ 5 คน + คู่แข่ง 1 เจ้า"
        />

        <div className="cw-quota-bar" style={{ margin: 0 }} data-testid="zbs-quota-bar">
          <div className="cw-quota-cell">
            <div className="cw-hint">ตัวอย่างภาคสนาม</div>
            <strong style={{ fontSize: 17 }}>{quota.samples} คน</strong>
          </div>
          <div className="cw-quota-cell">
            <div className="cw-hint">คนไม่รู้จักขั้นต่ำ</div>
            <strong style={{ fontSize: 17 }}>≥ {quota.minStrangers} คน</strong>
          </div>
          <div className="cw-quota-cell">
            <div className="cw-hint">ใช้ตัวเองไม่เกิน</div>
            <strong style={{ fontSize: 17 }}>≤ {quota.maxSelf} คน</strong>
          </div>
          <div className="cw-quota-cell">
            <div className="cw-hint">คู่แข่งทางตรงขั้นต่ำ</div>
            <strong style={{ fontSize: 17 }}>≥ {quota.minCompetitors} เจ้า</strong>
          </div>
          <div className="cw-quota-cell">
            <div className="cw-hint">รีวิวออนไลน์ (แนะนำ)</div>
            <strong style={{ fontSize: 17 }}>{quota.recReviews}+</strong>
          </div>
        </div>

        <div className="cw-two" style={{ paddingTop: 10, borderTop: '1px solid var(--rule)' }}>
          <label className="cw-field">
            <span className="cw-label">ระดับหัวข้อ</span>
            <select className="cw-select" disabled={isLocked} value={p.topic_level || 'Product'}
                    onChange={(e) => setP({ ...p, topic_level: e.target.value })}>
              <option value="Brand">Brand (ร้านเดียว/ยี่ห้อเดียว)</option>
              <option value="Product">Product (ประเภทสินค้า หลายร้าน)</option>
              <option value="Customer Solution">Customer Solution (ปัญหาของลูกค้า)</option>
            </select>
          </label>
          <label className="cw-field">
            <span className="cw-label">ชื่อหัวข้อวิจัย + พื้นที่ลงสนาม *</span>
            <input className="cw-input" disabled={isLocked} value={p.topic_title || ''}
                   onChange={(e) => setP({ ...p, topic_title: e.target.value })}
                   placeholder="เช่น ร้านกาแฟซื้อกลับย่านอโศกช่วงเช้าของพนักงานออฟฟิศ"
                   data-testid="zbs-topic-title" />
          </label>
        </div>
      </section>

      {/* Card 2: Public Google Drive / PDF Links */}
      <section className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 12 }}>
        <div>
          <h3 style={{ margin: '0 0 4px' }}>2. แนบลิงก์ไฟล์งานและหลักฐาน (Google Drive Public / PDF)</h3>
          <p className="cw-hint">
            รวมเอกสาร/ตาราง/รูปภาพไว้ใน PDF หรือ Google Drive แล้วตั้งค่าแชร์เป็น{' '}
            <strong>“ทุกคนที่มีลิงก์ดูได้” (Anyone with the link → Viewer)</strong>
          </p>
        </div>

        <label className="cw-field">
          <span className="cw-label">ลิงก์ไฟล์ PDF หรือโฟลเดอร์ Google Drive ของงานทั้งหมด (ข้อมูลดิบ 4 เรื่อง + ตารางคู่แข่ง + Insight)</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <input
              type="url"
              className="cw-input"
              style={{ flex: '1 1 280px' }}
              disabled={isLocked}
              value={p.work_url || ''}
              onChange={(e) => setP({ ...p, work_url: e.target.value })}
              placeholder="https://drive.google.com/file/d/... หรือ https://drive.google.com/drive/folders/..."
              data-testid="zbs-work-url"
            />
            {hasWorkUrl && (
              <a href={p.work_url} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--quiet cw-btn--sm">
                <ExternalLink size={14} /> เปิดทดสอบลิงก์
              </a>
            )}
            {workDriveId && (
              <button type="button" className="cw-btn cw-btn--quiet cw-btn--sm" onClick={() => setPreviewDrive((v) => !v)}>
                {previewDrive ? 'ซ่อนพรีวิว' : 'พรีวิว PDF'}
              </button>
            )}
          </div>
        </label>

        {workDriveId && previewDrive && (
          <div className="cw-yt-wrap" style={{ marginTop: 2 }}>
            <iframe src={`https://drive.google.com/file/d/${workDriveId}/preview`} title="พรีวิวไฟล์งาน ZBS04 จาก Google Drive" />
          </div>
        )}

        <label className="cw-field">
          <span className="cw-label">ลิงก์โฟลเดอร์รูปหลักฐานลงพื้นที่ / แคปรีวิว (Google Drive Public)</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <input
              type="url"
              className="cw-input"
              style={{ flex: '1 1 280px' }}
              disabled={isLocked}
              value={p.evidence_url || ''}
              onChange={(e) => setP({ ...p, evidence_url: e.target.value })}
              placeholder="https://drive.google.com/drive/folders/..."
              data-testid="zbs-evidence-url"
            />
            {hasEvidenceUrl && (
              <a href={p.evidence_url} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--quiet cw-btn--sm">
                <ExternalLink size={14} /> เปิดทดสอบลิงก์
              </a>
            )}
          </div>
        </label>

        <div className="cw-pill cw-pill--amber" style={{ whiteSpace: 'normal', borderRadius: 10, padding: '8px 12px' }}>
          <ShieldAlert size={15} />
          <span>PDPA: กรุณาเบลอหน้าผู้ให้สัมภาษณ์ในรูปหลักฐานบน Google Drive ก่อนแชร์ลิงก์ทุกครั้ง</span>
        </div>
      </section>

      {/* Card 3: Text fields in system */}
      <section className="cw-panel cw-panel-tint" style={{ marginBottom: 0, display: 'grid', gap: 12 }}>
        <div>
          <h3 style={{ margin: '0 0 4px' }}>3. ข้อความสรุปในระบบ (พิมพ์หรือวาง Text ตรงนี้ได้เลย)</h3>
          <p className="cw-hint">ถ้าวางข้อมูลดิบครบอยู่ใน PDF ลิงก์ด้านบนแล้ว ให้พิมพ์เฉพาะ Insight 1 หน้าในช่องแรก</p>
        </div>

        <label className="cw-field">
          <span className="cw-label">Insight 1 หน้า: "ถ้าจะเปิดกิจการนี้เอง ต้องทำอะไรบ้าง" (Pain Point หลัก · จุดแข็งที่จะสู้ · ข้อควรระวังทดสอบเชิงปริมาณต่อ)</span>
          <textarea
            rows={5}
            className="cw-textarea"
            disabled={isLocked}
            value={p.insight_text || ''}
            onChange={(e) => setP({ ...p, insight_text: e.target.value })}
            placeholder={'1) Pain Point หลักที่เจอจริง:\n2) จุดแข็งที่จะใช้สู้คู่แข่ง:\n3) สิ่งที่ต้องไปทดสอบเชิงปริมาณต่อ:'}
            data-testid="zbs-insight-text"
          />
        </label>

        <label className="cw-field">
          <span className="cw-label">ข้อมูลดิบ 4 เรื่อง (Behavior · Perception Unaided/Aided · Journey · Competitor Matrix) — ถ้าส่งเป็น PDF ด้านบนแล้วเว้นว่างได้</span>
          <textarea
            rows={5}
            className="cw-textarea"
            disabled={isLocked}
            value={p.raw_data_text || ''}
            onChange={(e) => setP({ ...p, raw_data_text: e.target.value })}
            placeholder="วางข้อความข้อมูลดิบ 4 เรื่อง หรือสรุปสาระสำคัญ..."
            data-testid="zbs-raw-text"
          />
        </label>
      </section>

      {/* Sticky Bar */}
      <div className="cw-sticky-bar">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {statusMeta && <span className={`cw-pill cw-pill--${statusMeta.tone}`}>{statusMeta.label}</span>}
          <span className={`cw-pill ${hasMembers && hasTopic ? 'cw-pill--green' : 'cw-pill--amber'}`}>
            {hasMembers && hasTopic && <CheckCircle2 size={12} />} กลุ่ม {groupSize} คน · หัวข้อ
          </span>
          <span className={`cw-pill ${hasWorkUrl || hasRawText ? 'cw-pill--green' : 'cw-pill--amber'}`}>
            {hasWorkUrl ? 'ลิงก์ไฟล์/Drive' : hasRawText ? 'Text ข้อมูลดิบ' : 'รอไฟล์/Text'}
          </span>
          <span className={`cw-pill ${hasInsight || hasWorkUrl ? 'cw-pill--green' : 'cw-pill--amber'}`}>
            Insight 1 หน้า
          </span>
          <span className={`cw-pill ${hasEvidenceUrl || hasWorkUrl ? 'cw-pill--green' : 'cw-pill--amber'}`}>
            หลักฐานลงพื้นที่
          </span>
          {initialSub?.submitted_at && (
            <span className="cw-hint">ส่งล่าสุด {formatThaiDateTime(initialSub.submitted_at)}</span>
          )}
        </div>

        {!isLocked && (
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="cw-btn cw-btn--quiet" disabled={saving}
                    onClick={() => persist('draft')} data-testid="zbs-save-draft">
              <Save size={15} /> บันทึกแบบร่างกลุ่ม
            </button>
            <button type="button" className="cw-btn cw-btn--primary" disabled={saving}
                    onClick={() => persist('submit')} data-testid="zbs-submit-btn">
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
              {initialSub?.status === 'submitted' ? 'อัปเดตงานที่ส่งแล้ว' : 'ส่งงานกลุ่ม'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
