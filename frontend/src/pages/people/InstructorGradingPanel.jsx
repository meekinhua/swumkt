import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2, Copy, Download, ExternalLink, Eye, Loader2, RotateCcw, Search, Settings, Shuffle, Terminal, Users, X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  STATUS_META, assignPeerCases, cwErrMsg, downloadCourseCsv, downloadGradingPack, extractDriveFileId,
  extractYoutubeId, fetchCourseSubmissions, fetchPeerAssignments, formatThaiDateTime, gradeSubmission,
  isValidHttpUrl, resolveCourseworkMediaUrl, updateCourse,
} from '@/pages/people/courseworkApi';

const letterGrade = (score) => {
  if (score >= 80) return 'A';
  if (score >= 75) return 'B+';
  if (score >= 70) return 'B';
  if (score >= 65) return 'C+';
  if (score >= 60) return 'C';
  if (score >= 55) return 'D+';
  if (score >= 50) return 'D';
  return 'F';
};

const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Instructor review, rubric scoring, peer assignment, CLI pack, course settings, and CSV export panel. */
export default function InstructorGradingPanel({ course, token, onCourseUpdated }) {
  const [items, setItems] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState(null);
  const [scores, setScores] = useState({});
  const [latePenalty, setLatePenalty] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [savingGrade, setSavingGrade] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showCliModal, setShowCliModal] = useState(false);
  const [downloadingPack, setDownloadingPack] = useState(false);
  const [showPeerModal, setShowPeerModal] = useState(false);
  const [peerList, setPeerList] = useState([]);
  const [peerReveal, setPeerReveal] = useState(Boolean(course?.peer_reveal_author));
  const [peerOverwrite, setPeerOverwrite] = useState(false);
  const [peerIncludeDraft, setPeerIncludeDraft] = useState(false);
  const [assigningPeers, setAssigningPeers] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [cfg, setCfg] = useState({
    deadline_at: toLocalInput(course?.deadline_at),
    hard_cutoff_at: toLocalInput(course?.hard_cutoff_at),
    late_penalty_per_day: course?.late_penalty_per_day ?? 0,
    accepting_submissions: course?.accepting_submissions ?? true,
  });

  const load = useCallback(() => {
    setLoading(true);
    fetchCourseSubmissions(course.slug, { status: statusFilter, q }, token)
      .then((d) => {
        setItems(d.items || []);
        setStats(d.stats || null);
      })
      .catch((e) => toast.error(cwErrMsg(e, 'โหลดรายการส่งงานไม่สำเร็จ')))
      .finally(() => setLoading(false));
  }, [course.slug, statusFilter, q, token]);

  useEffect(() => {
    load();
  }, [load]);

  const openReview = (sub) => {
    setSelected(sub);
    const sc = {};
    (course.rubric || []).forEach((r) => {
      sc[r.id] = sub.scores?.[r.id] ?? 0;
    });
    setScores(sc);
    setLatePenalty(sub.late_penalty ?? sub.suggested_late_penalty ?? 0);
    setFeedback(sub.feedback || '');
  };

  const rawTotal = (course.rubric || []).reduce((acc, r) => acc + (Number(scores[r.id]) || 0), 0);
  const netScore = Math.max(0, Math.round((rawTotal - (Number(latePenalty) || 0)) * 10) / 10);

  const submitGrade = async (status) => {
    if (!selected) return;
    setSavingGrade(true);
    try {
      await gradeSubmission(selected.id, {
        scores,
        late_penalty: Number(latePenalty) || 0,
        feedback,
        status,
      }, token);
      toast.success(status === 'graded' ? 'บันทึกคะแนนแล้ว' : 'ส่งกลับให้นิสิตแก้ไขแล้ว');
      setSelected(null);
      load();
    } catch (e) {
      toast.error(cwErrMsg(e, 'บันทึกผลตรวจไม่สำเร็จ'));
    } finally {
      setSavingGrade(false);
    }
  };

  const saveSettings = async (e) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await updateCourse(course.slug, {
        deadline_at: cfg.deadline_at ? `${cfg.deadline_at}:00+07:00` : null,
        hard_cutoff_at: cfg.hard_cutoff_at ? `${cfg.hard_cutoff_at}:00+07:00` : null,
        late_penalty_per_day: Number(cfg.late_penalty_per_day) || 0,
        accepting_submissions: Boolean(cfg.accepting_submissions),
      }, token);
      toast.success('บันทึกการตั้งค่ารายวิชาแล้ว');
      setShowSettings(false);
      onCourseUpdated?.(res.course);
    } catch (e2) {
      toast.error(cwErrMsg(e2, 'บันทึกการตั้งค่าไม่สำเร็จ'));
    } finally {
      setSavingSettings(false);
    }
  };

  const openPeerModal = async () => {
    setShowPeerModal(true);
    try {
      const d = await fetchPeerAssignments(course.slug, token);
      setPeerList(d.items || []);
      setPeerReveal(Boolean(d.peer_reveal_author));
    } catch (e) {
      toast.error(cwErrMsg(e, 'โหลดรายการจับคู่เคสเพื่อนไม่สำเร็จ'));
    }
  };

  const runPeerAssign = async () => {
    setAssigningPeers(true);
    try {
      const res = await assignPeerCases(course.slug, {
        mode: 'random',
        reveal_author: peerReveal,
        include_draft: peerIncludeDraft,
        overwrite: peerOverwrite,
      }, token);
      toast.success(`แจกเคสเพื่อนสำเร็จ ${res.assigned_count || 0} คน`);
      const d = await fetchPeerAssignments(course.slug, token);
      setPeerList(d.items || []);
      load();
    } catch (e) {
      toast.error(cwErrMsg(e, 'จับคู่เคสเพื่อนไม่สำเร็จ'));
    } finally {
      setAssigningPeers(false);
    }
  };

  const renderGraphicPreview = (sub) => {
    const p = sub.payload || {};
    const works = Array.isArray(p.works) ? p.works : [];
    const ytLegacy = extractYoutubeId(p.youtube_url);
    return (
      <div style={{ display: 'grid', gap: 14 }}>
        <div className="cw-goal-preview" style={{ marginTop: 0 }}>
          <div style={{ fontSize: 11, opacity: 0.72 }}>แบรนด์ ({p.brand_type || '-'}) · {p.brand_name || 'ไม่ระบุ'}</div>
          <div className="serif" style={{ fontSize: 19, marginTop: 4 }}>
            จาก “{p.goal_from || '-'}” ไป “{p.goal_to || '-'}”
          </div>
        </div>

        {works.length > 0 ? (
          <div style={{ display: 'grid', gap: 12 }}>
            {works.map((w, idx) => {
              const yt = extractYoutubeId(w.youtube_url);
              const imgs = Array.isArray(w.images) ? w.images.filter((im) => im?.url) : [];
              return (
                <div key={`${w.code}-${idx}`} className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 10 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="cw-pill cw-pill--dark">{w.code}</span>
                      <strong>{w.title}</strong>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {imgs.length > 0 && (
                        <span className="cw-pill cw-pill--green">รูปภาพ {imgs.length} รูป</span>
                      )}
                      {isValidHttpUrl(w.youtube_url) ? (
                        <a href={w.youtube_url} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--quiet cw-btn--sm">
                          <ExternalLink size={14} /> เปิดใน YouTube
                        </a>
                      ) : imgs.length === 0 ? <span className="cw-pill cw-pill--neutral">ไม่มีไฟล์/ลิงก์</span> : null}
                    </div>
                  </div>

                  {imgs.length > 0 && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 10 }}>
                      {imgs.map((im, iIdx) => {
                        const resolved = resolveCourseworkMediaUrl(im.url);
                        const isImg = resolved.includes('/api/coursework/images/') || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(resolved);
                        return (
                          <a key={`${im.url}-${iIdx}`} href={resolved} target="_blank" rel="noopener noreferrer"
                             style={{ display: 'grid', gap: 4, textDecoration: 'none', color: 'inherit' }}>
                            {isImg ? (
                              <img src={resolved} alt={im.caption || `${w.code} #${iIdx + 1}`} className="cw-thumb" />
                            ) : (
                              <div className="cw-thumb" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12 }}>
                                <ExternalLink size={14} style={{ marginRight: 4 }} /> เปิดดูรูป #{iIdx + 1}
                              </div>
                            )}
                            {im.caption && <span className="cw-hint" style={{ fontSize: 11.5 }}>{im.caption}</span>}
                          </a>
                        );
                      })}
                    </div>
                  )}

                  {yt && (
                    <div className="cw-yt-wrap" style={{ maxWidth: 520, marginTop: 0 }}>
                      <iframe loading="lazy" src={`https://www.youtube.com/embed/${yt}`} title={`${w.code} preview`} allowFullScreen />
                    </div>
                  )}

                  <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, margin: 0, background: '#FAF9F6', padding: 10, borderRadius: 8 }}>
                    {w.description || '(ไม่มีคำบรรยาย)'}
                  </pre>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 10 }}>
            {isValidHttpUrl(p.stills_url) && (
              <a href={p.stills_url} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--primary cw-btn--sm" style={{ justifySelf: 'start' }}>
                <ExternalLink size={14} /> เปิดไฟล์/โฟลเดอร์ S1–S5
              </a>
            )}
            {p.stills_captions && (
              <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, margin: 0, background: '#FAF9F6', padding: 10, borderRadius: 8 }}>
                {p.stills_captions}
              </pre>
            )}
            {ytLegacy && (
              <div className="cw-yt-wrap" style={{ maxWidth: 520 }}>
                <iframe loading="lazy" src={`https://www.youtube.com/embed/${ytLegacy}`} title="คลิปนิสิต" allowFullScreen />
              </div>
            )}
          </div>
        )}

        <div className="cw-panel cw-panel-tint" style={{ marginBottom: 0 }}>
          <strong style={{ fontSize: 13 }}>เครดิตรวม:</strong>
          <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, margin: '6px 0 0' }}>
            {p.clip_credits || '-'}
          </pre>
        </div>
      </div>
    );
  };

  const renderZbs04Preview = (sub) => {
    const p = sub.payload || {};
    const m = sub.metrics || {};
    const qInfo = m.quota || {};
    const driveId = extractDriveFileId(p.work_url);
    return (
      <div style={{ display: 'grid', gap: 14 }}>
        <div className="cw-panel cw-panel-tint" style={{ marginBottom: 0 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <span className="cw-pill cw-pill--dark">กลุ่ม {(p.members || []).length || p.group_size || 1} คน · ระดับ: {p.topic_level || '-'}</span>
            <span className="cw-pill cw-pill--neutral">
              เกณฑ์กลุ่ม: ตัวอย่าง {qInfo.samples || 5} · คนไม่รู้จัก ≥ {qInfo.min_strangers || 3} · คู่แข่ง ≥ {qInfo.min_competitors || 2}
            </span>
          </div>
          <h4 style={{ margin: '0 0 6px', fontSize: 17 }}>{p.topic_title || 'ไม่ระบุหัวข้อ'}</h4>
          {p.members_text && !(p.members || []).length && (
            <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, margin: '6px 0 0' }}>
              {p.members_text}
            </pre>
          )}
        </div>

        <div className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {isValidHttpUrl(p.work_url) && (
              <a href={p.work_url} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--primary cw-btn--sm">
                <ExternalLink size={14} /> เปิดไฟล์งานหลัก (Google Drive / PDF)
              </a>
            )}
            {isValidHttpUrl(p.evidence_url) && (
              <a href={p.evidence_url} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--ink cw-btn--sm">
                <ExternalLink size={14} /> เปิดโฟลเดอร์หลักฐานลงพื้นที่
              </a>
            )}
          </div>
          {driveId && (
            <div className="cw-yt-wrap" style={{ marginTop: 2 }}>
              <iframe src={`https://drive.google.com/file/d/${driveId}/preview`} title="พรีวิวไฟล์ PDF ZBS04" />
            </div>
          )}
        </div>

        <div className="cw-panel cw-panel-tint" style={{ marginBottom: 0 }}>
          <strong>Insight 1 หน้า:</strong>
          <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, margin: '6px 0 0', background: '#fff', padding: 10, borderRadius: 8 }}>
            {p.insight_text || '-'}
          </pre>
        </div>

        {p.raw_data_text && (
          <div className="cw-panel" style={{ marginBottom: 0 }}>
            <strong>ข้อมูลดิบ 4 เรื่อง (Text):</strong>
            <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, margin: '6px 0 0', background: '#FAF9F6', padding: 10, borderRadius: 8, maxHeight: 280, overflowY: 'auto' }}>
              {p.raw_data_text}
            </pre>
          </div>
        )}
      </div>
    );
  };

  const renderDigitalMarketingPreview = (sub) => {
    const p = sub.payload || {};
    const seo = p.seo || {};
    const proj = p.project || {};
    const weeks = Array.isArray(p.weeks) ? [...p.weeks].sort((a, b) => Number(a.week || 0) - Number(b.week || 0)) : [];
    const peer = p.peer_audit || {};
    return (
      <div style={{ display: 'grid', gap: 14 }}>
        <div className="cw-panel cw-panel-tint" style={{ marginBottom: 0, display: 'grid', gap: 6, fontSize: 13.5 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <span className="cw-pill cw-pill--dark">บันทึก {sub.metrics?.weeks_logged ?? 0}/8 สัปดาห์</span>
            <span className="cw-pill cw-pill--neutral">กลยุทธ์: {proj.strategy_goal || '-'}</span>
            {sub.assigned_peer_code && <span className="cw-pill cw-pill--blue">เคสรอบ 2: {sub.assigned_peer_code}</span>}
          </div>
          <div><strong>งานที่ 1 (SEO):</strong> {seo.keywords || '-'} ({seo.google_rank || '-'})</div>
          {isValidHttpUrl(seo.landing_url) && (
            <a href={seo.landing_url} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--quiet cw-btn--sm" style={{ justifySelf: 'start' }}>
              <ExternalLink size={13} /> {seo.landing_url}
            </a>
          )}
          {seo.seo_notes && <div className="cw-hint" style={{ fontSize: 12.5 }}>{seo.seo_notes}</div>}
          <div style={{ paddingTop: 6, borderTop: '1px solid var(--rule)' }}>
            <strong>Topic:</strong> {proj.topic || '-'} · <strong>Baseline:</strong> {proj.baseline_mode === 'existing' ? proj.baseline_detail : 'เริ่มจาก 0'}
          </div>
          <div><strong>Target:</strong> {proj.target_audience || '-'} · <strong>Platforms:</strong> {(proj.platforms || []).join(', ') || '-'}</div>
        </div>

        {weeks.filter((w) => w.what_done || w.objective || w.interpretation || w.metric_summary || (w.metric_images || []).length).map((w) => (
          <div key={w.week} className="cw-panel" style={{ marginBottom: 0, display: 'grid', gap: 6, fontSize: 13 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <strong>Week {w.week} {w.focus_type ? `· ${w.focus_type}` : ''}</strong>
              {isValidHttpUrl(w.evidence_url) && (
                <a href={w.evidence_url} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--quiet cw-btn--sm">
                  <ExternalLink size={12} /> หลักฐาน
                </a>
              )}
            </div>
            <div><strong>ทำอะไร:</strong> {w.what_done || '-'}</div>
            <div><strong>จุดประสงค์:</strong> {w.objective || '-'}</div>
            {w.metric_summary && (
              <div style={{ background: '#FFFDF7', border: '1px solid var(--rule)', padding: 8, borderRadius: 8 }}>
                <strong>บรรยาย Metric:</strong> {w.metric_summary}
              </div>
            )}
            {(w.metric_images || []).filter((im) => im?.url).length > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 8 }}>
                {w.metric_images.filter((im) => im?.url).map((im, idx) => {
                  const resolved = resolveCourseworkMediaUrl(im.url);
                  return (
                    <a key={idx} href={resolved} target="_blank" rel="noopener noreferrer"
                       style={{ display: 'grid', gap: 4, textDecoration: 'none', color: 'inherit' }}>
                      <img src={resolved} alt={im.caption || `Week ${w.week} Metric ${idx + 1}`} className="cw-thumb" />
                      {im.caption && <span className="cw-hint" style={{ fontSize: 11 }}>{im.caption}</span>}
                    </a>
                  );
                })}
              </div>
            )}
            {(w.metrics || []).filter((m) => m?.name || m?.value).length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {w.metrics.filter((m) => m?.name || m?.value).map((m, idx) => (
                  <span key={idx} className="cw-pill cw-pill--neutral" style={{ fontSize: 11.5 }}>
                    {m.name}: <strong>{m.value}</strong>{m.note ? ` (${m.note})` : ''}
                  </span>
                ))}
              </div>
            )}
            <div style={{ background: '#FAF9F6', padding: 8, borderRadius: 8 }}>
              <strong>ตีความผล:</strong> {w.interpretation || '-'}
              {w.correction && <div style={{ marginTop: 4 }}><strong>Correction:</strong> {w.correction}</div>}
            </div>
          </div>
        ))}

        {(peer.result_summary || peer.root_cause || peer.real_solution) && (
          <div className="cw-panel" style={{ marginBottom: 0, borderLeft: '4px solid #1D4ED8', display: 'grid', gap: 6, fontSize: 13 }}>
            <strong>รอบ 2 · วิเคราะห์เคสเพื่อน ({sub.assigned_peer_code || '-'})</strong>
            <div><strong>ผลที่เพื่อนทำ:</strong> {peer.result_summary || '-'}</div>
            <div><strong>ปัญหาแท้จริง (Root Cause):</strong> {peer.root_cause || '-'}</div>
            <div><strong>ทางแก้จริง:</strong> {peer.real_solution || '-'}</div>
            {peer.verification_metrics && <div><strong>ตัวชี้วัดพิสูจน์:</strong> {peer.verification_metrics}</div>}
          </div>
        )}
      </div>
    );
  };

  const renderMarketResearchPreview = (sub) => {
    const p = sub.payload || {};
    const m = sub.metrics || {};
    const presYt = extractYoutubeId(p.presentation_url);
    const links = [
      { label: 'โฟลเดอร์ Qual Raw Data', url: p.qual_folder_url },
      { label: 'Google Form', url: p.survey_form_url },
      { label: 'Raw Survey Sheet', url: p.raw_responses_url },
      { label: 'Brand Health Check (swumkt.org)', url: p.brand_study_url },
      { label: 'Conjoint Analysis (swumkt.org)', url: p.conjoint_study_url },
      { label: 'รายงานสรุป / Slides', url: p.report_url },
      { label: 'คลิปพรีเซนต์ออนไลน์', url: p.presentation_url },
    ].filter((l) => isValidHttpUrl(l.url));

    return (
      <div style={{ display: 'grid', gap: 14 }}>
        <div className="cw-panel cw-panel-tint" style={{ marginBottom: 0, display: 'grid', gap: 6, fontSize: 13.5 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <span className="cw-pill cw-pill--dark">ประชากร: {p.population_type === 'finite' ? `Finite N=${p.population_size || '-'}` : 'Infinite / ไม่ทราบยอด'}</span>
            <span className={`cw-pill cw-pill--${m.sample_ok ? 'green' : 'amber'}`}>
              ตัวอย่างจริง: {m.sample_collected ?? 0} / เกณฑ์ Yamane ≥ {m.yamane_min ?? 400} ({m.sample_ok ? 'ผ่านเกณฑ์' : 'ยังไม่ถึงเกณฑ์'})
            </span>
          </div>
          <h4 style={{ margin: '4px 0 0', fontSize: 17 }}>{p.research_topic || 'ไม่ระบุหัวข้อ'}</h4>
          <div className="cw-hint" style={{ fontSize: 13 }}>ประชากรเป้าหมาย: {p.population_desc || '-'}</div>
        </div>

        {links.length > 0 && (
          <div className="cw-panel" style={{ marginBottom: 0, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {links.map((l) => (
              <a key={l.label} href={l.url} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--quiet cw-btn--sm">
                <ExternalLink size={13} /> {l.label}
              </a>
            ))}
          </div>
        )}

        {presYt && (
          <div className="cw-yt-wrap" style={{ maxWidth: 520, marginTop: 0 }}>
            <iframe loading="lazy" src={`https://www.youtube.com/embed/${presYt}`} title="วิดีโอพรีเซนต์ Market Research" allowFullScreen />
          </div>
        )}

        {p.qual_insights && (
          <div className="cw-panel" style={{ marginBottom: 0 }}>
            <strong>Key Insights จาก Qual รอบแรก &amp; ประเด็นที่นำไปคอนเฟิร์ม:</strong>
            <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, margin: '6px 0 0', background: '#FAF9F6', padding: 10, borderRadius: 8 }}>
              {p.qual_insights}
            </pre>
          </div>
        )}

        {p.executive_summary && (
          <div className="cw-panel cw-panel-tint" style={{ marginBottom: 0 }}>
            <strong>สรุปผลเชิงปริมาณ (จริงแค่ไหน %) &amp; คำแนะนำควรทำ / ไม่ควรทำ:</strong>
            <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, margin: '6px 0 0', background: '#fff', padding: 10, borderRadius: 8 }}>
              {p.executive_summary}
            </pre>
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={{ display: 'grid', gap: 18 }} data-testid="instructor-grading-panel">
      {/* Stats Strip */}
      {stats && (
        <div className="cw-quota-bar" style={{ margin: 0 }}>
          <div className="cw-quota-cell"><div className="cw-hint">ทั้งหมด</div><strong style={{ fontSize: 20 }}>{stats.total}</strong></div>
          <div className="cw-quota-cell is-ok"><div className="cw-hint">ส่งแล้ว (รอตรวจ)</div><strong style={{ fontSize: 20 }}>{stats.submitted}</strong></div>
          <div className="cw-quota-cell"><div className="cw-hint">ตรวจแล้ว</div><strong style={{ fontSize: 20 }}>{stats.graded}</strong></div>
          <div className="cw-quota-cell"><div className="cw-hint">แบบร่าง</div><strong style={{ fontSize: 20 }}>{stats.draft}</strong></div>
          <div className="cw-quota-cell"><div className="cw-hint">ส่งช้า</div><strong style={{ fontSize: 20 }}>{stats.late}</strong></div>
          <div className="cw-quota-cell"><div className="cw-hint">คะแนนเฉลี่ย</div><strong style={{ fontSize: 20 }}>{stats.avg_score ?? '-'}</strong></div>
        </div>
      )}

      {/* Toolbar */}
      <div className="cw-panel" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center', marginBottom: 0 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', flex: 1 }}>
          <div style={{ position: 'relative', minWidth: 220, flex: '1 1 240px', maxWidth: 340 }}>
            <input className="cw-input" value={q} onChange={(e) => setQ(e.target.value)}
                   onKeyDown={(e) => e.key === 'Enter' && load()}
                   placeholder="ค้นหารหัส ชื่อ แบรนด์ หรือหัวข้อ..." style={{ paddingLeft: 34 }} />
            <Search size={15} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: '#6B7280' }} />
          </div>
          <select className="cw-select" style={{ width: 'auto' }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">ทุกสถานะ</option>
            <option value="submitted">รอตรวจ (ส่งแล้ว)</option>
            <option value="graded">ตรวจแล้ว</option>
            <option value="revision_requested">ส่งกลับแก้ไข</option>
            <option value="draft">แบบร่าง</option>
          </select>
          <button type="button" className="cw-btn cw-btn--quiet cw-btn--sm" onClick={load}>ค้นหา</button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {course.template_type === 'digital_marketing_8w' && (
            <button type="button" className="cw-btn cw-btn--primary cw-btn--sm" data-testid="cw-peer-assign-btn"
                    onClick={openPeerModal}>
              <Users size={15} /> แจกเคสเพื่อน (รอบ 2)
            </button>
          )}
          <button type="button" className="cw-btn cw-btn--quiet cw-btn--sm" onClick={() => setShowSettings(true)}>
            <Settings size={15} /> ตั้งค่าวันส่ง/รายวิชา
          </button>
          <button type="button" className="cw-btn cw-btn--quiet cw-btn--sm" data-testid="cw-cli-pull-btn"
                  onClick={() => setShowCliModal(true)}>
            <Terminal size={15} /> ดึงไปตรวจ CLI / AI
          </button>
          <button type="button" className="cw-btn cw-btn--ink cw-btn--sm"
                  onClick={() => downloadCourseCsv(course.slug, token).catch((e) => toast.error(cwErrMsg(e, 'Export ไม่สำเร็จ')))}>
            <Download size={15} /> Export CSV
          </button>
        </div>
      </div>

      {/* Submissions Table */}
      <div className="cw-panel cw-table-wrap" style={{ padding: 0, overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: 36, textAlign: 'center' }}><Loader2 className="animate-spin mx-auto" /></div>
        ) : items.length === 0 ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--ink-3)' }}>ยังไม่มีงานในตัวกรองนี้</div>
        ) : (
          <table className="cw-table">
            <thead>
              <tr>
                <th>นิสิต / กลุ่ม</th>
                <th>แบรนด์ / หัวข้อ</th>
                <th>ความครบ</th>
                <th>สถานะ</th>
                <th>คะแนน / เกรด</th>
                <th>ส่งเมื่อ</th>
                <th>ตรวจ</th>
              </tr>
            </thead>
            <tbody>
              {items.map((sub) => {
                const stMeta = STATUS_META[sub.status] || STATUS_META.draft;
                const p = sub.payload || {};
                const members = Array.isArray(p.members) ? p.members.filter((x) => x?.student_id || x?.name) : [];
                const summaryTitle = p.brand_name
                  ? `${p.brand_name} (จาก ${p.goal_from || '?'} → ${p.goal_to || '?'})`
                  : p.project?.topic
                    ? `${p.project.topic}${p.seo?.keywords ? ` · SEO: ${p.seo.keywords}` : ''}`
                    : p.research_topic || p.seo?.keywords || p.topic_title || p.title || '-';
                return (
                  <tr key={sub.id}>
                    <td>
                      <strong>{sub.student_id || '-'}</strong>
                      <div style={{ fontSize: 13 }}>
                        {sub.student_name}
                        {members.length > 1 && <span className="cw-pill cw-pill--neutral" style={{ marginLeft: 6, fontSize: 11 }}>กลุ่ม {members.length} คน</span>}
                      </div>
                      {members.length > 1 && (
                        <div className="cw-hint" style={{ fontSize: 11.5 }}>
                          {members.slice(1).map((m) => `${m.student_id || ''} ${m.name || ''}`.trim()).join(', ')}
                        </div>
                      )}
                      {sub.section && <div className="cw-hint">{sub.section}</div>}
                    </td>
                    <td style={{ maxWidth: 260 }}>
                      <div>{summaryTitle}</div>
                      {course.template_type === 'graphic_rebrand' && sub.metrics?.stills_done != null && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                          <span className="cw-pill cw-pill--neutral" style={{ fontSize: 11 }}>
                            ภาพนิ่ง {sub.metrics.stills_done}/5 · คลิป {sub.metrics.has_clip ? '✓' : '—'}
                          </span>
                        </div>
                      )}
                      {course.template_type === 'digital_marketing_8w' && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                          <span className="cw-pill cw-pill--neutral" style={{ fontSize: 11 }}>
                            บันทึก {sub.metrics?.weeks_logged ?? 0}/8 wk
                          </span>
                          {sub.assigned_peer_code && (
                            <span className="cw-pill cw-pill--blue" style={{ fontSize: 11 }}>
                              รอบ 2: {sub.assigned_peer_code}
                            </span>
                          )}
                        </div>
                      )}
                      {course.template_type === 'market_research_full' && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                          <span className={`cw-pill cw-pill--${sub.metrics?.sample_ok ? 'green' : 'amber'}`} style={{ fontSize: 11 }}>
                            n={sub.metrics?.sample_collected ?? 0} / {sub.metrics?.yamane_min ?? 400}
                          </span>
                        </div>
                      )}
                    </td>
                    <td>
                      <span className="cw-pill cw-pill--neutral">{sub.metrics?.completeness_pct ?? 0}%</span>
                    </td>
                    <td>
                      <span className={`cw-pill cw-pill--${stMeta.tone}`}>{stMeta.label}</span>
                      {sub.late_days > 0 && <div className="cw-hint" style={{ color: '#B45309' }}>ช้า {sub.late_days} วัน</div>}
                    </td>
                    <td>
                      {sub.final_score != null ? (
                        <strong>{sub.final_score}/100 ({sub.grade || letterGrade(sub.final_score)})</strong>
                      ) : '—'}
                    </td>
                    <td style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
                      {sub.submitted_at ? formatThaiDateTime(sub.submitted_at) : 'ยังไม่ส่ง'}
                    </td>
                    <td>
                      <button type="button" className="cw-btn cw-btn--primary cw-btn--sm" onClick={() => openReview(sub)}>
                        <Eye size={14} /> ตรวจงาน
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Review & Grade Modal */}
      {selected && (
        <div className="cw-modal-backdrop" onClick={() => !savingGrade && setSelected(null)}>
          <div className="cw-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 16 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 20 }}>{selected.student_id} · {selected.student_name}</h3>
                <p className="cw-hint">{selected.user_email} {selected.section ? `· ${selected.section}` : ''}</p>
                {Array.isArray(selected.payload?.members) && selected.payload.members.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                    {selected.payload.members.map((m, idx) => (
                      <span key={idx} className="cw-pill cw-pill--neutral">
                        {idx + 1}) {m.student_id} {m.name}{m.role ? ` (${m.role})` : ''}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <button type="button" className="cw-btn cw-btn--quiet cw-btn--sm" onClick={() => setSelected(null)}>
                <X size={16} />
              </button>
            </div>

            {course.template_type === 'graphic_rebrand' && renderGraphicPreview(selected)}
            {course.template_type === 'qual_research_4topics' && renderZbs04Preview(selected)}
            {course.template_type === 'digital_marketing_8w' && renderDigitalMarketingPreview(selected)}
            {course.template_type === 'market_research_full' && renderMarketResearchPreview(selected)}
            {course.template_type === 'general_submission' && (
              <div className="cw-panel" style={{ display: 'grid', gap: 10 }}>
                <h4 style={{ margin: 0 }}>{selected.payload?.title}</h4>
                {isValidHttpUrl(selected.payload?.work_url) && (
                  <a href={selected.payload.work_url} target="_blank" rel="noopener noreferrer" className="cw-btn cw-btn--primary cw-btn--sm" style={{ justifySelf: 'start' }}>
                    <ExternalLink size={14} /> เปิดไฟล์/ลิงก์งาน
                  </a>
                )}
                {extractDriveFileId(selected.payload?.work_url) && (
                  <div className="cw-yt-wrap">
                    <iframe src={`https://drive.google.com/file/d/${extractDriveFileId(selected.payload.work_url)}/preview`} title="พรีวิวไฟล์" />
                  </div>
                )}
                <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{selected.payload?.notes}</p>
              </div>
            )}

            {/* Rubric Grading Box */}
            <div className="cw-panel cw-panel-tint" style={{ marginTop: 18, marginBottom: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <h4 style={{ margin: 0, fontSize: 17 }}>ให้คะแนนตามเกณฑ์ Rubric</h4>
                <span className="cw-pill cw-pill--dark">รวมสุทธิ {netScore}/100 ({letterGrade(netScore)})</span>
              </div>

              <div className="cw-two" style={{ marginBottom: 12 }}>
                {(course.rubric || []).map((r) => (
                  <label key={r.id} className="cw-field">
                    <span className="cw-label">{r.label} (เต็ม {r.max_score})</span>
                    <input type="number" step="0.5" min={0} max={r.max_score} className="cw-input"
                           value={scores[r.id] ?? 0}
                           onChange={(e) => setScores({ ...scores, [r.id]: Number(e.target.value) })} />
                  </label>
                ))}
                <label className="cw-field">
                  <span className="cw-label">หักส่งช้า (ระบบคำนวณ {selected.suggested_late_penalty || 0} คะแนน)</span>
                  <input type="number" step="0.5" min={0} max={100} className="cw-input"
                         value={latePenalty}
                         onChange={(e) => setLatePenalty(e.target.value)} />
                </label>
              </div>

              <label className="cw-field" style={{ marginBottom: 14 }}>
                <span className="cw-label">ข้อเสนอแนะ / Feedback ถึงนิสิต</span>
                <textarea rows={3} className="cw-textarea" value={feedback}
                          onChange={(e) => setFeedback(e.target.value)}
                          placeholder="จุดแข็ง จุดที่ควรปรับ..." />
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button type="button" className="cw-btn cw-btn--quiet" disabled={savingGrade}
                        onClick={() => submitGrade('revision_requested')}>
                  <RotateCcw size={15} /> ส่งกลับให้แก้ไข
                </button>
                <button type="button" className="cw-btn cw-btn--primary" disabled={savingGrade}
                        onClick={() => submitGrade('graded')}>
                  <CheckCircle2 size={15} /> บันทึกคะแนน ({netScore} · {letterGrade(netScore)})
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Peer Case Assignment Modal (Digital Marketing Phase 2) */}
      {showPeerModal && (
        <div className="cw-modal-backdrop" onClick={() => !assigningPeers && setShowPeerModal(false)}>
          <div className="cw-modal" style={{ maxWidth: 720 }} onClick={(e) => e.stopPropagation()} data-testid="cw-peer-modal">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h3 style={{ margin: 0 }}>แจกเคสเพื่อน (รอบ 2) · {course.course_code}</h3>
              <button type="button" className="cw-btn cw-btn--quiet cw-btn--sm" onClick={() => setShowPeerModal(false)}><X size={16} /></button>
            </div>

            <div className="cw-panel cw-panel-tint" style={{ marginBottom: 14, display: 'grid', gap: 10 }}>
              <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>
                ระบบจะสุ่มจับคู่ให้นิสิตแต่ละคนได้งานของเพื่อน 1 เคส (การันตีไม่ซ้ำงานตัวเอง) เพื่อนำไปอ่านบันทึก 8 สัปดาห์ + รูป Metric
                แล้ววิเคราะห์ว่าผลลัพธ์เป็นอย่างไร ปัญหาที่แท้จริงคืออะไร และควรแก้อย่างไร
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 13.5 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={peerReveal} onChange={(e) => setPeerReveal(e.target.checked)} />
                  <span>เปิดเผยชื่อเจ้าของเคส (ค่าเริ่มต้นคือปิดชื่อ)</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={peerIncludeDraft} onChange={(e) => setPeerIncludeDraft(e.target.checked)} />
                  <span>รวมแบบร่าง (Draft) ด้วย</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={peerOverwrite} onChange={(e) => setPeerOverwrite(e.target.checked)} />
                  <span>สุ่มจับคู่ใหม่ทั้งหมด (ทับคู่เดิม)</span>
                </label>
              </div>
              <div>
                <button type="button" className="cw-btn cw-btn--primary cw-btn--sm" disabled={assigningPeers}
                        onClick={runPeerAssign} data-testid="cw-run-peer-assign-btn">
                  {assigningPeers ? <Loader2 size={14} className="animate-spin" /> : <Shuffle size={14} />}
                  สุ่มแจกเคสเพื่อนทันที
                </button>
              </div>
            </div>

            <div className="cw-table-wrap">
              <table className="cw-table">
                <thead>
                  <tr>
                    <th>นิสิตผู้ตรวจเคส</th>
                    <th>เคสที่ได้</th>
                    <th>เจ้าของเคสเดิม</th>
                    <th>ส่งวิเคราะห์รอบ 2</th>
                  </tr>
                </thead>
                <tbody>
                  {peerList.length === 0 ? (
                    <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--ink-3)' }}>ยังไม่มีนิสิตส่งงาน</td></tr>
                  ) : peerList.map((row) => (
                    <tr key={row.student_submission_id}>
                      <td><strong>{row.student_id || '-'}</strong> {row.student_name}</td>
                      <td>{row.assigned_peer_code ? <span className="cw-pill cw-pill--blue">{row.assigned_peer_code}</span> : '—'}</td>
                      <td>{row.peer_student_name ? `${row.peer_student_id || ''} ${row.peer_student_name}` : '—'}</td>
                      <td>{row.has_peer_audit ? <span className="cw-pill cw-pill--green">ส่งรอบ 2 แล้ว</span> : <span className="cw-pill cw-pill--neutral">รอส่ง</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* CLI / AI Pull & Batch Grading Modal */}
      {showCliModal && (
        <div className="cw-modal-backdrop" onClick={() => setShowCliModal(false)}>
          <div className="cw-modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()} data-testid="cw-cli-modal">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h3 style={{ margin: 0 }}>ดึงงานไปตรวจในเครื่อง / CLI &amp; AI · {course.course_code}</h3>
              <button type="button" className="cw-btn cw-btn--quiet cw-btn--sm" onClick={() => setShowCliModal(false)}><X size={16} /></button>
            </div>

            <div style={{ display: 'grid', gap: 14 }}>
              <div className="cw-panel cw-panel-tint" style={{ marginBottom: 0, display: 'grid', gap: 10 }}>
                <div style={{ fontSize: 13.5, lineHeight: 1.6 }}>
                  สามารถดึงงานส่งทั้งหมด (รวม YouTube URL, Google Drive PDF, รายชื่อสมาชิกกลุ่ม และ Rubric) ลงมาตรวจในเครื่องผ่าน <code>gradectl.py</code> แล้วส่งคะแนนกลับขึ้นเว็บแบบ batch ได้ทันที
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    className="cw-btn cw-btn--ink cw-btn--sm"
                    disabled={downloadingPack}
                    onClick={() => {
                      setDownloadingPack(true);
                      downloadGradingPack(course.slug, token)
                        .then(() => toast.success('ดาวน์โหลด Grading Pack (.json) แล้ว'))
                        .catch((e) => toast.error(cwErrMsg(e, 'ดาวน์โหลดไม่สำเร็จ')))
                        .finally(() => setDownloadingPack(false));
                    }}
                  >
                    <Download size={15} /> {downloadingPack ? 'กำลังดึง...' : 'ดาวน์โหลด Grading Pack (.json)'}
                  </button>
                  <Link to="/admin/cms/setup" className="cw-btn cw-btn--quiet cw-btn--sm">
                    สร้างคีย์ coursework.* ที่ /admin/cms/setup
                  </Link>
                </div>
              </div>

              {[
                { label: '1) ดูรายวิชาจากทุกระบบ (ใหม่ + เก่า)', cmd: 'python backend/scripts/gradectl.py courses' },
                { label: '2) ดึงงานวิชานี้ลง grading_inbox/', cmd: `python backend/scripts/gradectl.py pull ${course.slug}` },
                { label: '3) ดึงทุกวิชาที่ยังไม่ตรวจ (จากทุกระบบ)', cmd: 'python backend/scripts/gradectl.py pull --all --status ungraded' },
                { label: '4) ตรวจเสร็จแล้ว ทดสอบ & ส่งคะแนนกลับเว็บ', cmd: `python backend/scripts/gradectl.py push grading_inbox/${course.slug}/grades.json --dry-run` },
                { label: '5) ส่งคะแนนจริงกลับเว็บ', cmd: `python backend/scripts/gradectl.py push grading_inbox/${course.slug}/grades.json` },
              ].map((step) => (
                <div key={step.label} style={{ display: 'grid', gap: 4 }}>
                  <div className="cw-label" style={{ marginBottom: 0 }}>{step.label}</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <code style={{
                      flex: 1, fontSize: 12.5, background: '#111827', color: '#F9FAFB',
                      padding: '8px 10px', borderRadius: 8, overflowX: 'auto', whiteSpace: 'nowrap',
                    }}>
                      {step.cmd}
                    </code>
                    <button
                      type="button"
                      className="cw-btn cw-btn--quiet cw-btn--sm"
                      onClick={() => {
                        navigator.clipboard?.writeText(step.cmd);
                        toast.success('คัดลอกคำสั่งแล้ว');
                      }}
                    >
                      <Copy size={14} /> คัดลอก
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Course Settings Modal */}
      {showSettings && (
        <div className="cw-modal-backdrop" onClick={() => !savingSettings && setShowSettings(false)}>
          <div className="cw-modal" style={{ maxWidth: 540 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h3 style={{ margin: 0 }}>ตั้งค่าการรับส่งงาน · {course.course_code}</h3>
              <button type="button" className="cw-btn cw-btn--quiet cw-btn--sm" onClick={() => setShowSettings(false)}><X size={16} /></button>
            </div>
            <form onSubmit={saveSettings} style={{ display: 'grid', gap: 12 }}>
              <label className="cw-field">
                <span className="cw-label">กำหนดส่งปกติ (Deadline)</span>
                <input type="datetime-local" className="cw-input" value={cfg.deadline_at}
                       onChange={(e) => setCfg({ ...cfg, deadline_at: e.target.value })} />
              </label>
              <label className="cw-field">
                <span className="cw-label">วันปิดรับขั้นสุดท้าย (Hard Cutoff)</span>
                <input type="datetime-local" className="cw-input" value={cfg.hard_cutoff_at}
                       onChange={(e) => setCfg({ ...cfg, hard_cutoff_at: e.target.value })} />
              </label>
              <label className="cw-field">
                <span className="cw-label">หักคะแนนส่งช้า (คะแนนต่อวัน)</span>
                <input type="number" min={0} max={50} className="cw-input" value={cfg.late_penalty_per_day}
                       onChange={(e) => setCfg({ ...cfg, late_penalty_per_day: e.target.value })} />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
                <input type="checkbox" checked={Boolean(cfg.accepting_submissions)}
                       onChange={(e) => setCfg({ ...cfg, accepting_submissions: e.target.checked })} />
                <span>เปิดรับการส่งงานในขณะนี้</span>
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 8 }}>
                <button type="button" className="cw-btn cw-btn--quiet" onClick={() => setShowSettings(false)}>ยกเลิก</button>
                <button type="submit" className="cw-btn cw-btn--primary" disabled={savingSettings}>
                  {savingSettings ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่า'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
