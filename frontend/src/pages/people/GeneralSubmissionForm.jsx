import React, { useEffect, useState } from 'react';
import { ExternalLink, Loader2, Save, Send } from 'lucide-react';
import { toast } from 'sonner';
import {
  STATUS_META, cwErrMsg, extractDriveFileId, formatThaiDateTime, isValidHttpUrl, saveMySubmission,
} from '@/pages/people/courseworkApi';
import GroupMembersField, { seedMembers } from '@/pages/people/GroupMembersField';

/** Minimal URL + Text + Group Members submission form for general future courses. */
export default function GeneralSubmissionForm({ course, initialSub, user, token, onSaved }) {
  const [members, setMembers] = useState(() => seedMembers(initialSub, user));
  const [section, setSection] = useState(initialSub?.section || '');
  const [title, setTitle] = useState(initialSub?.payload?.title || '');
  const [workUrl, setWorkUrl] = useState(initialSub?.payload?.work_url || '');
  const [notes, setNotes] = useState(initialSub?.payload?.notes || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setMembers(seedMembers(initialSub, user));
    if (initialSub) {
      setSection(initialSub.section || '');
      setTitle(initialSub.payload?.title || '');
      setWorkUrl(initialSub.payload?.work_url || '');
      setNotes(initialSub.payload?.notes || '');
    }
  }, [initialSub, user]);

  const isLocked = initialSub?.status === 'graded';
  const lead = members[0] || { student_id: '', name: '' };
  const driveId = extractDriveFileId(workUrl);

  const persist = async (action) => {
    const validMembers = members.filter((m) => m.student_id?.trim() || m.name?.trim());
    if (action === 'submit' && (!lead.student_id?.trim() || !lead.name?.trim() || !title.trim())) {
      toast.error('กรุณากรอกรหัสนิสิต ชื่อ-นามสกุล และหัวข้องาน');
      return;
    }
    if (action === 'submit' && !isValidHttpUrl(workUrl) && !notes.trim()) {
      toast.error('กรุณาแนบลิงก์ Google Drive / PDF หรือเขียนข้อความสรุปงาน');
      return;
    }
    setSaving(true);
    try {
      const cleanedMembers = validMembers.length ? validMembers : [lead];
      const res = await saveMySubmission(course.slug, {
        action,
        student_id: (lead.student_id || '').trim(),
        student_name: (lead.name || '').trim(),
        section: section.trim(),
        payload: { title: title.trim(), work_url: workUrl.trim(), notes, members: cleanedMembers },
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
    <div style={{ display: 'grid', gap: 18 }} data-testid="general-submission-form">
      {initialSub?.status === 'graded' && (
        <div className="cw-panel" style={{ borderColor: '#2563EB', background: '#EFF6FF', marginBottom: 0 }}>
          <span className="cw-pill cw-pill--blue">ตรวจให้คะแนนแล้ว</span>
          <h3 style={{ margin: '8px 0 4px', fontSize: 22 }}>
            คะแนนสุทธิ {initialSub.final_score}/100 · เกรด {initialSub.grade}
          </h3>
          {initialSub.feedback && <p style={{ margin: '6px 0 0' }}><strong>ความเห็นอาจารย์:</strong> {initialSub.feedback}</p>}
        </div>
      )}

      <section className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 12 }}>
        <h3 style={{ margin: 0 }}>1. รายชื่อผู้ส่งงาน / สมาชิกกลุ่ม</h3>
        <GroupMembersField
          members={members}
          onChange={setMembers}
          maxMembers={course.max_group_size > 1 ? course.max_group_size : 6}
          locked={isLocked}
          section={section}
          onSectionChange={setSection}
        />
      </section>

      <section className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 12 }}>
        <h3 style={{ margin: 0 }}>2. หัวข้อ ลิงก์ Google Drive / PDF และคำอธิบาย</h3>
        <label className="cw-field">
          <span className="cw-label">หัวข้องานที่ส่ง *</span>
          <input className="cw-input" disabled={isLocked} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="cw-field">
          <span className="cw-label">ลิงก์งานบน Google Drive / PDF / YouTube (เปิดสิทธิ์ Public / Anyone with the link)</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <input type="url" className="cw-input" style={{ flex: '1 1 280px' }} disabled={isLocked}
                   value={workUrl} onChange={(e) => setWorkUrl(e.target.value)}
                   placeholder="https://drive.google.com/..." />
            {isValidHttpUrl(workUrl) && (
              <a href={workUrl} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--quiet cw-btn--sm">
                <ExternalLink size={14} /> เปิดทดสอบลิงก์
              </a>
            )}
          </div>
        </label>
        {driveId && (
          <div className="cw-yt-wrap" style={{ marginTop: 2 }}>
            <iframe src={`https://drive.google.com/file/d/${driveId}/preview`} title="พรีวิว PDF" />
          </div>
        )}
        <label className="cw-field">
          <span className="cw-label">ข้อความสรุป / คำประกอบงาน (Text)</span>
          <textarea rows={5} className="cw-textarea" disabled={isLocked} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </section>

      <div className="cw-sticky-bar">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {statusMeta && <span className={`cw-pill cw-pill--${statusMeta.tone}`}>{statusMeta.label}</span>}
          {initialSub?.submitted_at && <span className="cw-hint">ส่งล่าสุด {formatThaiDateTime(initialSub.submitted_at)}</span>}
        </div>
        {!isLocked && (
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" className="cw-btn cw-btn--quiet" disabled={saving} onClick={() => persist('draft')}>
              <Save size={15} /> บันทึกแบบร่าง
            </button>
            <button type="button" className="cw-btn cw-btn--primary" disabled={saving} onClick={() => persist('submit')}>
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} ส่งงาน
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
