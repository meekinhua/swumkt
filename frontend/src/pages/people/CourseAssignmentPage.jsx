import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  BookOpen, Calendar, Check, ClipboardList, Copy, ExternalLink, Lock, Send, ShieldCheck, Users, User,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import useDocumentMeta from '@/hooks/useDocumentMeta';
import { Footer, Topbar } from '@/pages/swumkt/SwumktComponents';
import {
  deadlineState, fetchCourseDetail, fetchMySubmission, formatThaiDateTime,
} from '@/pages/people/courseworkApi';
import GraphicSubmissionForm from '@/pages/people/GraphicSubmissionForm';
import Zbs04SubmissionForm from '@/pages/people/Zbs04SubmissionForm';
import DigitalMarketingSubmissionForm from '@/pages/people/DigitalMarketingSubmissionForm';
import MarketResearchSubmissionForm from '@/pages/people/MarketResearchSubmissionForm';
import GeneralSubmissionForm from '@/pages/people/GeneralSubmissionForm';
import InstructorGradingPanel from '@/pages/people/InstructorGradingPanel';
import '@/pages/people/coursework.css';

const ZBS_QUOTA_ROWS = [
  { members: 1, samples: 5, self: 1, comp: '2', reviews: '30+' },
  { members: 2, samples: 10, self: 2, comp: '3', reviews: '50+' },
  { members: 3, samples: 15, self: 3, comp: '3–4', reviews: '80+' },
  { members: 4, samples: 20, self: 4, comp: '4', reviews: '100+' },
  { members: 5, samples: 25, self: 5, comp: '5', reviews: '150+' },
];

export default function CourseAssignmentPage() {
  const { slug, courseSlug } = useParams();
  const location = useLocation();
  const { user, token } = useAuth();
  const [course, setCourse] = useState(null);
  const [faculty, setFaculty] = useState(null);
  const [isInstructor, setIsInstructor] = useState(false);
  const [mySub, setMySub] = useState(null);
  const [assignedPeerCase, setAssignedPeerCase] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(false);
  const [tab, setTab] = useState('submit');
  const [copiedId, setCopiedId] = useState('');

  const loadCourse = useCallback(() => {
    setLoading(true);
    setErr(false);
    fetchCourseDetail(courseSlug, token)
      .then((d) => {
        setCourse(d.course);
        setFaculty(d.faculty);
        setIsInstructor(Boolean(d.is_instructor));
      })
      .catch(() => setErr(true))
      .finally(() => setLoading(false));
  }, [courseSlug, token]);

  useEffect(() => {
    loadCourse();
  }, [loadCourse]);

  useEffect(() => {
    if (!token || !courseSlug) {
      setMySub(null);
      setAssignedPeerCase(null);
      return;
    }
    fetchMySubmission(courseSlug, token)
      .then((d) => {
        setMySub(d.submission || null);
        setAssignedPeerCase(d.assigned_peer_case || null);
      })
      .catch(() => {
        setMySub(null);
        setAssignedPeerCase(null);
      });
  }, [courseSlug, token, user?.id]);

  const facName = faculty
    ? `${faculty.title_th || ''}${faculty.name_th || ''}`
    : slug;

  useDocumentMeta(course ? {
    title: `${course.course_code} (${course.semester}) · ส่งงาน · ${facName}`,
    description: course.subtitle || course.title,
  } : { title: 'ส่งงานรายวิชา · SWU MKT' });

  const copyPrompt = async (id, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      toast.success('คัดลอก Prompt แล้ว นำไปวางใน ChatGPT / Gemini / Claude ได้เลย');
      setTimeout(() => setCopiedId(''), 1800);
    } catch {
      toast.error('คัดลอกอัตโนมัติไม่ได้ กรุณากดคลุมข้อความแล้ว Ctrl+C');
    }
  };

  if (loading && !course) {
    return (
      <div>
        <Topbar active="people" />
        <main className="swu-container" style={{ padding: '72px 32px' }}>
          <p style={{ color: 'var(--ink-3)' }}>กำลังโหลดรายวิชา...</p>
        </main>
        <Footer />
      </div>
    );
  }

  if (err || !course) {
    return (
      <div>
        <Topbar active="people" />
        <main className="swu-container" style={{ padding: '72px 32px' }}>
          <h1 className="h-section">ไม่พบรายวิชานี้</h1>
          <p><Link to={`/people/${slug}`}>← กลับไปหน้าอาจารย์</Link></p>
        </main>
        <Footer />
      </div>
    );
  }

  const dl = deadlineState(course.deadline_at, course.hard_cutoff_at);
  const redirectTarget = encodeURIComponent(`${location.pathname}${location.search}`);

  return (
    <div data-testid="course-assignment-page">
      <Topbar active="people" />

      <main className="swu-container cw-main" style={{ padding: '28px 32px 72px' }}>
        <nav className="be-tiny" aria-label="breadcrumb" style={{ color: 'var(--ink-3)', fontSize: 12.5, marginBottom: 18 }}>
          <Link to="/" style={{ color: 'inherit' }}>หน้าแรก</Link> /{' '}
          <Link to="/people" style={{ color: 'inherit' }}>คณาจารย์</Link> /{' '}
          <Link to={`/people/${slug}`} style={{ color: 'inherit' }}>{facName}</Link> /{' '}
          <span>{course.course_code} ({course.semester})</span>
        </nav>

        {/* Course Hero */}
        <header className="cw-panel cw-panel-tint" style={{ marginBottom: 22 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            <span className="cw-pill cw-pill--dark">
              <BookOpen size={13} /> {course.course_code} · ภาค {course.semester}
            </span>
            <span className="cw-pill cw-pill--neutral">
              {course.submission_mode === 'group'
                ? <><Users size={13} /> งานกลุ่ม 1–{course.max_group_size} คน</>
                : <><User size={13} /> งานเดี่ยว</>}
            </span>
            <span className={`cw-pill cw-pill--${dl.tone}`}>
              <Calendar size={13} /> {dl.label}
            </span>
          </div>

          <h1 className="h-display" style={{ fontSize: 'clamp(26px, 3.6vw, 40px)', margin: '0 0 8px' }}>
            {course.title}
          </h1>
          {course.subtitle && (
            <p style={{ margin: '0 0 8px', fontSize: 15.5, color: 'var(--ink-2)', maxWidth: '72ch', lineHeight: 1.55 }}>
              {course.subtitle}
            </p>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 13, color: 'var(--ink-3)' }}>
            <span>อาจารย์ผู้สอน: <strong style={{ color: 'var(--ink-1)' }}>{facName}</strong></span>
            {course.deadline_at && <span>กำหนดส่ง: <strong style={{ color: 'var(--ink-1)' }}>{formatThaiDateTime(course.deadline_at)}</strong></span>}
            {course.hard_cutoff_at && <span>ปิดรับขั้นสุดท้าย: {formatThaiDateTime(course.hard_cutoff_at)} (ช้าหักวันละ {course.late_penalty_per_day} คะแนน)</span>}
          </div>
        </header>

        {/* Section Tabs */}
        <div className="cw-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'submit'}
                  className={`cw-tab ${tab === 'submit' ? 'is-active' : ''}`}
                  onClick={() => setTab('submit')} data-testid="cw-tab-submit">
            <Send size={15} /> ส่งงาน / แก้ไขงานของฉัน
          </button>
          <button type="button" role="tab" aria-selected={tab === 'brief'}
                  className={`cw-tab ${tab === 'brief' ? 'is-active' : ''}`}
                  onClick={() => setTab('brief')} data-testid="cw-tab-brief">
            <ClipboardList size={15} />
            {course.template_type === 'qual_research_4topics' ? 'คู่มือโจทย์ · เกณฑ์ · Prompt 0–3' : 'คู่มือโจทย์ · เกณฑ์ · คลิปทบทวน'}
          </button>
          {isInstructor && (
            <button type="button" role="tab" aria-selected={tab === 'grade'}
                    className={`cw-tab ${tab === 'grade' ? 'is-active' : ''}`}
                    onClick={() => setTab('grade')} data-testid="cw-tab-grade">
              <ShieldCheck size={15} /> ตรวจงาน &amp; Export คะแนน
            </button>
          )}
        </div>

        {/* TAB 1: Brief & Guides */}
        {tab === 'brief' && (
          <div style={{ display: 'grid', gap: 18 }} data-testid="cw-brief-panel">
            {course.brief_intro && (
              <section className="cw-panel">
                <h3>โจทย์และเป้าหมาย</h3>
                <p style={{ margin: 0, fontSize: 15, lineHeight: 1.65, color: 'var(--ink-2)' }}>{course.brief_intro}</p>
              </section>
            )}

            {course.template_type === 'qual_research_4topics' && (
              <section className="cw-panel">
                <h3>โควตาตัวอย่างและคู่แข่งตามขนาดกลุ่ม (สำคัญมาก)</h3>
                <div className="cw-table-wrap" style={{ marginTop: 10 }}>
                  <table className="cw-table">
                    <thead>
                      <tr>
                        <th>สมาชิกกลุ่ม</th>
                        <th>ตัวอย่างภาคสนาม (×5)</th>
                        <th>คนไม่รู้จักขั้นต่ำ (≥50%)</th>
                        <th>ใช้ตัวเองไม่เกิน</th>
                        <th>คู่แข่งทางตรงขั้นต่ำ</th>
                        <th>รีวิวออนไลน์ (แนะนำ)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ZBS_QUOTA_ROWS.map((r) => (
                        <tr key={r.members}>
                          <td><strong>{r.members} คน</strong></td>
                          <td>{r.samples} ตัวอย่าง</td>
                          <td>{Math.ceil(r.samples / 2)} คน</td>
                          <td>{r.self} ตัวอย่าง</td>
                          <td>{r.comp} เจ้า</td>
                          <td>{r.reviews}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {!!(course.deliverables || []).length && (
              <section className="cw-panel">
                <h3>สิ่งที่ต้องส่ง</h3>
                <div className="cw-slot-grid" style={{ marginTop: 12 }}>
                  {course.deliverables.map((d) => (
                    <div key={d.code} className="cw-slot-card">
                      <span className="cw-pill cw-pill--dark" style={{ alignSelf: 'flex-start' }}>{d.code}</span>
                      <strong style={{ fontSize: 15.5 }}>{d.name}</strong>
                      <p className="cw-hint" style={{ fontSize: 13.5, color: 'var(--ink-2)' }}>{d.detail}</p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <div className="cw-two">
              <section className="cw-panel" style={{ marginBottom: 0 }}>
                <h3>เกณฑ์คะแนนเต็ม 100</h3>
                <div className="cw-table-wrap" style={{ marginTop: 8 }}>
                  <table className="cw-table">
                    <thead><tr><th>หัวข้อเกณฑ์</th><th style={{ width: 90 }}>คะแนน</th></tr></thead>
                    <tbody>
                      {(course.rubric || []).map((r) => (
                        <tr key={r.id}><td>{r.label}</td><td><strong>{r.max_score}</strong></td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {course.grading_scale && <p className="cw-hint" style={{ marginTop: 10 }}>{course.grading_scale}</p>}
              </section>

              <section className="cw-panel" style={{ marginBottom: 0 }}>
                <h3>กติกาและข้อควรระวัง</h3>
                <ul style={{ margin: '10px 0 0', paddingLeft: 18, display: 'grid', gap: 6, fontSize: 13.5, color: 'var(--ink-2)' }}>
                  {(course.rules || []).map((r, i) => <li key={i}>{r}</li>)}
                </ul>
                {!!(course.review_questions || []).length && (
                  <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--rule)' }}>
                    <strong style={{ fontSize: 13.5 }}>คำถามที่อาจารย์ใช้ตรวจ:</strong>
                    <ol style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13.5, color: 'var(--ink-2)' }}>
                      {course.review_questions.map((q, i) => <li key={i}>{q}</li>)}
                    </ol>
                  </div>
                )}
              </section>
            </div>

            {!!(course.review_videos || []).length && (
              <section className="cw-panel">
                <h3>คลิปคาบเรียนที่ใช้ทบทวน ({course.review_videos.length} คลิป)</h3>
                <div className="cw-grid" style={{ marginTop: 12 }}>
                  {course.review_videos.map((v, i) => (
                    <a key={i} href={v.url} target="_blank" rel="noopener noreferrer" className="cw-slot-card"
                       style={{ textDecoration: 'none', color: 'inherit', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 13.5, fontWeight: 600 }}>{v.label}</span>
                      <ExternalLink size={15} color="#C8102E" style={{ flexShrink: 0 }} />
                    </a>
                  ))}
                </div>
              </section>
            )}

            {!!(course.prompts || []).length && (
              <section className="cw-panel">
                <h3>Prompt 0–3 สำหรับวางแผนวิจัยด้วย AI (ก๊อปวางใน ChatGPT / Gemini / Claude)</h3>
                <p className="cw-hint" style={{ marginBottom: 14 }}>
                  AI ช่วยร่างแผนได้ แต่ห้ามให้ AI แต่งคำตอบลูกค้าหรือเดาข้อมูลคู่แข่ง ข้อมูลทุกช่องต้องไปเก็บจริง
                </p>
                <div style={{ display: 'grid', gap: 16 }}>
                  {course.prompts.map((pr) => (
                    <div key={pr.id} className="cw-slot-card">
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                        <div>
                          <strong style={{ fontSize: 15.5 }}>{pr.title}</strong>
                          <p className="cw-hint">{pr.subtitle}</p>
                        </div>
                        <button type="button" className="cw-btn cw-btn--ink cw-btn--sm"
                                onClick={() => copyPrompt(pr.id, pr.template)} data-testid={`copy-${pr.id}`}>
                          {copiedId === pr.id ? <><Check size={14} /> คัดลอกแล้ว</> : <><Copy size={14} /> คัดลอก Prompt</>}
                        </button>
                      </div>
                      <pre className="cw-prompt-pre" style={{ margin: 0 }}>{pr.template}</pre>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* TAB 2: Submission Studio */}
        {tab === 'submit' && (
          !user ? (
            <section className="cw-panel cw-panel-tint" style={{ textAlign: 'center', padding: '42px 24px' }} data-testid="cw-login-gate">
              <Lock size={34} color="#C8102E" style={{ margin: '0 auto 12px' }} />
              <h2 className="serif" style={{ margin: '0 0 8px', fontSize: 24 }}>เข้าสู่ระบบเพื่อบันทึกแบบร่างและส่งงาน</h2>
              <p className="cw-hint" style={{ maxWidth: '48ch', margin: '0 auto 20px', fontSize: 14.5 }}>
                เข้าสู่ระบบด้วยบัญชีนิสิตหรือ Google เพื่อให้ระบบผูกงานไว้กับบัญชีของคุณ กลับมาแก้ไขแบบร่างและติดตามคะแนนได้ตลอด
              </p>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
                <Link to={`/login?redirect=${redirectTarget}`} className="cw-btn cw-btn--primary" data-testid="cw-login-cta">
                  เข้าสู่ระบบเพื่อส่งงาน
                </Link>
                <button type="button" className="cw-btn cw-btn--quiet" onClick={() => setTab('brief')}>
                  อ่านคู่มือโจทย์และเกณฑ์ก่อน
                </button>
              </div>
            </section>
          ) : course.template_type === 'graphic_rebrand' ? (
            <GraphicSubmissionForm course={course} initialSub={mySub} user={user} token={token} onSaved={setMySub} />
          ) : course.template_type === 'qual_research_4topics' ? (
            <Zbs04SubmissionForm course={course} initialSub={mySub} user={user} token={token} onSaved={setMySub} />
          ) : course.template_type === 'digital_marketing_8w' ? (
            <DigitalMarketingSubmissionForm
              course={course}
              initialSub={mySub}
              assignedPeerCase={assignedPeerCase}
              user={user}
              token={token}
              onSaved={setMySub}
            />
          ) : course.template_type === 'market_research_full' ? (
            <MarketResearchSubmissionForm
              course={course}
              initialSub={mySub}
              user={user}
              token={token}
              onSaved={setMySub}
            />
          ) : (
            <GeneralSubmissionForm course={course} initialSub={mySub} user={user} token={token} onSaved={setMySub} />
          )
        )}

        {/* TAB 3: Instructor Grading */}
        {tab === 'grade' && isInstructor && (
          <InstructorGradingPanel course={course} token={token} onCourseUpdated={(next) => setCourse(next)} />
        )}
      </main>

      <Footer />
    </div>
  );
}
