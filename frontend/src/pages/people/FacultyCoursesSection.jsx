import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen, Calendar, CheckCircle2, ClipboardCheck, Clock, Plus, Users, User, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import {
  STATUS_META, createCourse, cwErrMsg, deadlineState, fetchFacultyCourses,
} from '@/pages/people/courseworkApi';
import '@/pages/people/coursework.css';

const TEMPLATE_LABELS = {
  graphic_rebrand: 'Graphic Rebrand (ภาพนิ่ง S1–S5 + คลิป)',
  qual_research_4topics: 'วิจัยตลาดเชิงคุณภาพ 4 เรื่อง + Insight 1 หน้า',
  digital_marketing_8w: 'Digital Marketing (SEO + บันทึก 8 สัปดาห์ + วิเคราะห์เคสเพื่อน)',
  market_research_full: 'Market Research (Qual → Quant n≥400 + Brand Health & Conjoint)',
  general_submission: 'แบบฟอร์มส่งงานทั่วไป (ไฟล์ / ลิงก์ / ข้อความ)',
};

export default function FacultyCoursesSection({ faculty }) {
  const { user, token } = useAuth();
  const [courses, setCourses] = useState([]);
  const [isInstructor, setIsInstructor] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    course_code: '',
    semester: '1/2569',
    title: '',
    subtitle: '',
    brief_intro: '',
    template_type: 'general_submission',
    submission_mode: 'individual',
    max_group_size: 1,
    deadline_at: '',
    late_penalty_per_day: 0,
  });

  const load = useCallback(() => {
    if (!faculty?.slug) return;
    setLoading(true);
    fetchFacultyCourses(faculty.slug, token)
      .then((d) => {
        setCourses(d.items || []);
        setIsInstructor(Boolean(d.is_instructor));
      })
      .catch(() => setCourses([]))
      .finally(() => setLoading(false));
  }, [faculty?.slug, token]);

  useEffect(() => {
    load();
  }, [load, user?.id]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await createCourse({
        faculty_slug: faculty.slug,
        course_code: form.course_code,
        semester: form.semester,
        title: form.title,
        subtitle: form.subtitle,
        brief_intro: form.brief_intro,
        template_type: form.template_type,
        submission_mode: form.submission_mode,
        max_group_size: Number(form.max_group_size) || 1,
        deadline_at: form.deadline_at ? `${form.deadline_at}:00+07:00` : null,
        late_penalty_per_day: Number(form.late_penalty_per_day) || 0,
      }, token);
      toast.success('เพิ่มรายวิชาและกล่องส่งงานแล้ว');
      setShowAdd(false);
      setForm({
        course_code: '', semester: '1/2569', title: '', subtitle: '', brief_intro: '',
        template_type: 'general_submission', submission_mode: 'individual',
        max_group_size: 1, deadline_at: '', late_penalty_per_day: 0,
      });
      load();
    } catch (err) {
      toast.error(cwErrMsg(err, 'เพิ่มรายวิชาไม่สำเร็จ'));
    } finally {
      setSaving(false);
    }
  };

  if (loading && !courses.length) return null;
  if (!courses.length && !isInstructor) return null;

  return (
    <section
      className="swu-container cw-section"
      style={{ padding: '36px 32px 44px' }}
      aria-labelledby="cw-sec-title"
      data-testid="faculty-courses-section"
    >
      <div className="cw-head">
        <div>
          <div className="be-tiny" style={{ color: '#C8102E', letterSpacing: '.08em', fontSize: 11, fontWeight: 700 }}>
            ● COURSEWORK &amp; ASSIGNMENT PORTAL
          </div>
          <h2 id="cw-sec-title" className="h-section" style={{ fontSize: 28, margin: '6px 0 4px' }}>
            รายวิชาและระบบส่งงาน ({courses.length} วิชา)
          </h2>
          <p className="cw-hint">
            แยกหน้าส่งงานเฉพาะตามโจทย์และเกณฑ์คะแนนของแต่ละวิชา รองรับทั้งการบันทึกแบบร่าง อัปโหลดหลักฐาน และตรวจงานออนไลน์
          </p>
        </div>

        {isInstructor && (
          <button
            type="button"
            className="cw-btn cw-btn--ink"
            onClick={() => setShowAdd(true)}
            data-testid="cw-add-course-btn"
          >
            <Plus size={16} />
            เพิ่มรายวิชาใหม่
          </button>
        )}
      </div>

      {courses.length === 0 ? (
        <div className="cw-panel cw-panel-tint">
          <p style={{ margin: 0, color: 'var(--ink-2)' }}>
            ยังไม่มีรายวิชาส่งงานสำหรับอาจารย์ท่านนี้ กดปุ่ม “เพิ่มรายวิชาใหม่” เพื่อเปิดกล่องรับส่งงาน
          </p>
        </div>
      ) : (
        <div className="cw-grid">
          {courses.map((c) => {
            const dl = deadlineState(c.deadline_at, c.hard_cutoff_at);
            const mySub = c.my_submission;
            const myMeta = mySub ? STATUS_META[mySub.status] : null;
            return (
              <article key={c.slug} className="cw-card" data-testid={`cw-course-card-${c.slug}`}>
                <div className="cw-card-top">
                  <span className="cw-pill cw-pill--dark">
                    <BookOpen size={13} />
                    {c.course_code} · {c.semester}
                  </span>
                  <span className="cw-pill cw-pill--neutral">
                    {c.submission_mode === 'group' ? (
                      <><Users size={13} /> งานกลุ่ม 1–{c.max_group_size} คน</>
                    ) : (
                      <><User size={13} /> งานเดี่ยว</>
                    )}
                  </span>
                </div>

                <div>
                  <h3 className="serif" style={{ margin: '2px 0 6px', fontSize: 20, lineHeight: 1.35 }}>
                    {c.title}
                  </h3>
                  {c.subtitle && (
                    <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>
                      {c.subtitle}
                    </p>
                  )}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 'auto' }}>
                  <span className={`cw-pill cw-pill--${dl.tone}`}>
                    {dl.code === 'open' ? <Calendar size={13} /> : <Clock size={13} />}
                    {dl.label}
                  </span>
                  {myMeta && (
                    <span className={`cw-pill cw-pill--${myMeta.tone}`}>
                      <CheckCircle2 size={13} />
                      {myMeta.label}
                      {mySub?.status === 'graded' && mySub?.final_score != null
                        ? ` · ${mySub.final_score}/100 (${mySub.grade || ''})`
                        : ''}
                    </span>
                  )}
                  {isInstructor && c.stats && (
                    <span className="cw-pill cw-pill--blue">
                      <ClipboardCheck size={13} />
                      ส่งแล้ว {c.stats.submitted + c.stats.graded} · ร่าง {c.stats.draft}
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 10, borderTop: '1px solid var(--rule)' }}>
                  <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
                    เกณฑ์เต็ม {c.rubric_total || 100} คะแนน
                  </span>
                  <Link
                    to={`/people/${faculty.slug}/courses/${c.slug}`}
                    className="cw-btn cw-btn--primary cw-btn--sm"
                    data-testid={`cw-open-course-${c.slug}`}
                  >
                    เข้าหน้าส่งงาน / รายละเอียด →
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {showAdd && (
        <div className="cw-modal-backdrop" onClick={() => !saving && setShowAdd(false)}>
          <div className="cw-modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h3 style={{ margin: 0, fontSize: 20 }}>เพิ่มรายวิชา / กล่องส่งงานใหม่</h3>
              <button type="button" className="cw-btn cw-btn--quiet cw-btn--sm" onClick={() => setShowAdd(false)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleCreate} style={{ display: 'grid', gap: 14 }}>
              <div className="cw-two">
                <label className="cw-field">
                  <span className="cw-label">รหัส/ชื่อวิชา *</span>
                  <input className="cw-input" required value={form.course_code}
                         onChange={(e) => setForm({ ...form, course_code: e.target.value })}
                         placeholder="เช่น MKT301 หรือ Brand Strategy" />
                </label>
                <label className="cw-field">
                  <span className="cw-label">ภาคเรียน</span>
                  <input className="cw-input" required value={form.semester}
                         onChange={(e) => setForm({ ...form, semester: e.target.value })}
                         placeholder="เช่น 2/2569" />
                </label>
              </div>
              <label className="cw-field">
                <span className="cw-label">ชื่อโจทย์ / Term Work *</span>
                <input className="cw-input" required value={form.title}
                       onChange={(e) => setForm({ ...form, title: e.target.value })}
                       placeholder="เช่น Term Work: แผนกลยุทธ์แบรนด์" />
              </label>
              <label className="cw-field">
                <span className="cw-label">คำอธิบายสั้นๆ</span>
                <input className="cw-input" value={form.subtitle}
                       onChange={(e) => setForm({ ...form, subtitle: e.target.value })}
                       placeholder="สิ่งที่นิสิตต้องส่งโดยย่อ" />
              </label>
              <div className="cw-two">
                <label className="cw-field">
                  <span className="cw-label">รูปแบบฟอร์มส่งงาน</span>
                  <select className="cw-select" value={form.template_type}
                          onChange={(e) => setForm({ ...form, template_type: e.target.value })}>
                    {Object.entries(TEMPLATE_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>{lbl}</option>
                    ))}
                  </select>
                </label>
                <label className="cw-field">
                  <span className="cw-label">ประเภทการส่ง</span>
                  <select className="cw-select" value={form.submission_mode}
                          onChange={(e) => setForm({
                            ...form,
                            submission_mode: e.target.value,
                            max_group_size: e.target.value === 'group' ? Math.max(2, form.max_group_size) : 1,
                          })}>
                    <option value="individual">งานเดี่ยว</option>
                    <option value="group">งานกลุ่ม</option>
                  </select>
                </label>
              </div>
              <div className="cw-three">
                <label className="cw-field">
                  <span className="cw-label">จำนวนสมาชิกสูงสุด</span>
                  <input type="number" min={1} max={10} className="cw-input" value={form.max_group_size}
                         onChange={(e) => setForm({ ...form, max_group_size: e.target.value })} />
                </label>
                <label className="cw-field">
                  <span className="cw-label">กำหนดส่ง (ถ้ามี)</span>
                  <input type="datetime-local" className="cw-input" value={form.deadline_at}
                         onChange={(e) => setForm({ ...form, deadline_at: e.target.value })} />
                </label>
                <label className="cw-field">
                  <span className="cw-label">หักส่งช้า (คะแนน/วัน)</span>
                  <input type="number" min={0} max={50} className="cw-input" value={form.late_penalty_per_day}
                         onChange={(e) => setForm({ ...form, late_penalty_per_day: e.target.value })} />
                </label>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 8 }}>
                <button type="button" className="cw-btn cw-btn--quiet" onClick={() => setShowAdd(false)}>ยกเลิก</button>
                <button type="submit" className="cw-btn cw-btn--primary" disabled={saving}>
                  {saving ? 'กำลังสร้าง...' : 'สร้างรายวิชา'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
