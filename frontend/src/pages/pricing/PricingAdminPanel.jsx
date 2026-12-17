import React, { useEffect, useState, useCallback } from 'react';
import axios from 'axios';
import { CheckCircle2, RefreshCw, Plus, Trash2, RotateCcw, ShieldCheck, AlertTriangle } from 'lucide-react';
import { runBuiltInSanityTests } from './pricingEngine';
import PlatformLogo from './PlatformLogo';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const emptyNewPlatform = () => ({
  id: '',
  name: '',
  short_name: '',
  group: 'marketplace',
  formula_type: 'marketplace',
  enabled: true,
  sort_order: 20,
  confidence: 'official',
  confidence_label: 'ทางการ',
  supports_mall: false,
  supports_shipping_base: true,
  gp_pct_default: 30,
  gp_range_label: '',
  entry_fee_baht_default: 0,
  entry_fee_range_label: '',
  effective_from: new Date().toISOString().slice(0, 10),
  last_checked: new Date().toISOString().slice(0, 10),
  source_url: '',
  source_quote: '',
  notes: '',
  logo_url: '',
  brand_color: '#FACC15',
  commission: {
    nonmall: { general: 10.7 },
    mall: {},
  },
  fee_components: [],
  addons: [],
  scheduled_rates: [],
});

export default function PricingAdminPanel({ config, onConfigUpdated }) {
  const [subTab, setSubTab] = useState('queue'); // queue | platforms | formulas | versions
  const [stateData, setStateData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  // Selected platform draft for editing or creating
  const [selectedId, setSelectedId] = useState('tiktok_shop');
  const [isCreating, setIsCreating] = useState(false);
  const [plDraft, setPlDraft] = useState(null);

  // Formula rules & category drafts
  const [rulesDraft, setRulesDraft] = useState(() => config?.formula_rules || {});
  const [catsDraft, setCatsDraft] = useState(() => config?.categories || []);
  const [autoDraft, setAutoDraft] = useState(() => config?.auto_update || {
    enabled: true,
    interval_days: 14,
    auto_apply_safe_diffs: true,
    max_auto_apply_delta_pp: 3.0,
  });
  const [sanityResult, setSanityResult] = useState(null);

  // Editable values for queue approve override
  const [queueEdits, setQueueEdits] = useState({});

  const authHeaders = () => {
    const token = localStorage.getItem('token');
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  const loadAdminState = useCallback(async () => {
    setLoading(true);
    setErrMsg('');
    try {
      const r = await axios.get(`${API}/pricing/admin/state`, { headers: authHeaders() });
      setStateData(r.data);
      if (r.data?.config) {
        onConfigUpdated?.(r.data.config);
        setRulesDraft(r.data.config.formula_rules || {});
        setCatsDraft(r.data.config.categories || []);
      }
      if (r.data?.auto_update) {
        setAutoDraft(r.data.auto_update);
        if (r.data?.config) {
          onConfigUpdated?.({ ...r.data.config, auto_update: r.data.auto_update });
        }
      }
    } catch (e) {
      setErrMsg(e?.response?.data?.detail || 'โหลดข้อมูลหลังบ้านไม่สำเร็จ กรุณาตรวจสอบสิทธิ์แอดมิน');
    } finally {
      setLoading(false);
    }
  }, [onConfigUpdated]);

  useEffect(() => {
    loadAdminState();
  }, [loadAdminState]);

  useEffect(() => {
    if (isCreating) return;
    const pls = stateData?.config?.platforms || config?.platforms || [];
    const found = pls.find((p) => p.id === selectedId) || pls[0];
    if (found) {
      setSelectedId(found.id);
      setPlDraft(JSON.parse(JSON.stringify(found)));
    }
  }, [selectedId, isCreating, stateData, config]);

  const handleCheckSources = async () => {
    setBusy(true);
    setStatusMsg('');
    setErrMsg('');
    try {
      const r = await axios.post(`${API}/pricing/admin/check-sources`, {}, { headers: authHeaders() });
      setStatusMsg(
        `เช็กแหล่งข้อมูลเสร็จแล้ว: ปรับเรตอัตโนมัติ ${r.data.auto_applied_count || 0} รายการ · ส่งเข้าคิวตรวจ ${r.data.created_proposals || 0} รายการ${
          (r.data.flags || []).length ? ` · ธงเตือน: ${r.data.flags.join(', ')}` : ''
        }`,
      );
      await loadAdminState();
    } catch (e) {
      setErrMsg(e?.response?.data?.detail || 'เช็กแหล่งข้อมูลไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAutoUpdate = async () => {
    setBusy(true);
    setStatusMsg('');
    setErrMsg('');
    try {
      const r = await axios.put(
        `${API}/pricing/admin/auto-update`,
        {
          enabled: Boolean(autoDraft.enabled),
          interval_days: Number(autoDraft.interval_days || 14),
          auto_apply_safe_diffs: Boolean(autoDraft.auto_apply_safe_diffs),
          max_auto_apply_delta_pp: Number(autoDraft.max_auto_apply_delta_pp || 3.0),
        },
        { headers: authHeaders() },
      );
      if (r.data?.auto_update) setAutoDraft(r.data.auto_update);
      setStatusMsg(`บันทึกตารางอัปเดตอัตโนมัติทุก ${r.data?.auto_update?.interval_days || 14} วันเรียบร้อย`);
      await loadAdminState();
    } catch (e) {
      setErrMsg(e?.response?.data?.detail || 'บันทึกตารางอัปเดตอัตโนมัติไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleApproveQueue = async (item) => {
    setBusy(true);
    setErrMsg('');
    try {
      const edited = queueEdits[item.id];
      const payload = edited !== undefined && edited !== '' ? { approved_value: Number(edited) } : {};
      const r = await axios.post(`${API}/pricing/admin/queue/${item.id}/approve`, payload, { headers: authHeaders() });
      setStatusMsg(`อนุมัติขึ้นเว็บแล้ว -> เวอร์ชัน ${r.data?.config?.version || ''}`);
      await loadAdminState();
    } catch (e) {
      setErrMsg(e?.response?.data?.detail || 'อนุมัติไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleRejectQueue = async (itemId) => {
    setBusy(true);
    setErrMsg('');
    try {
      await axios.post(`${API}/pricing/admin/queue/${itemId}/reject`, { reason: 'ปฏิเสธจากคิวตรวจ' }, { headers: authHeaders() });
      setStatusMsg('ปฏิเสธรายการจากคิวตรวจแล้ว (ไม่ขึ้นหน้าเว็บ)');
      await loadAdminState();
    } catch (e) {
      setErrMsg(e?.response?.data?.detail || 'ปฏิเสธไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePlatform = async () => {
    if (!plDraft || !plDraft.id || !plDraft.name) {
      setErrMsg('กรุณากรอกรหัสช่องทาง (ภาษาอังกฤษพิมพ์เล็ก/ขีดล่าง) และชื่อช่องทาง');
      return;
    }
    setBusy(true);
    setErrMsg('');
    setStatusMsg('');
    try {
      const url = isCreating
        ? `${API}/pricing/admin/platforms`
        : `${API}/pricing/admin/platforms/${encodeURIComponent(plDraft.id)}`;
      const method = isCreating ? 'post' : 'put';
      const r = await axios({ method, url, data: plDraft, headers: authHeaders() });
      setIsCreating(false);
      setSelectedId(plDraft.id);
      setStatusMsg(`บันทึก "${plDraft.name}" ขึ้นเว็บทันที -> เวอร์ชัน ${r.data?.config?.version || ''}`);
      await loadAdminState();
    } catch (e) {
      setErrMsg(e?.response?.data?.detail || 'บันทึกข้อมูลช่องทางไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePlatform = async () => {
    if (!plDraft?.id || isCreating) return;
    if (!window.confirm(`ยืนยันการลบช่องทาง "${plDraft.name}" ออกจากระบบใช่ไหม? (สามารถย้อนเวอร์ชันคืนได้)`)) return;
    setBusy(true);
    setErrMsg('');
    try {
      const r = await axios.delete(`${API}/pricing/admin/platforms/${encodeURIComponent(plDraft.id)}`, { headers: authHeaders() });
      setStatusMsg(`ลบช่องทาง ${plDraft.id} แล้ว -> เวอร์ชัน ${r.data?.config?.version || ''}`);
      setSelectedId('tiktok_shop');
      await loadAdminState();
    } catch (e) {
      setErrMsg(e?.response?.data?.detail || 'ลบช่องทางไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleRunSanity = () => {
    const testCfg = {
      ...(stateData?.config || config),
      categories: catsDraft,
      formula_rules: rulesDraft,
    };
    setSanityResult(runBuiltInSanityTests(testCfg));
  };

  const handleSaveFormulaRules = async () => {
    setBusy(true);
    setErrMsg('');
    setStatusMsg('');
    try {
      const r = await axios.put(`${API}/pricing/admin/formula-rules`, rulesDraft, { headers: authHeaders() });
      await axios.put(`${API}/pricing/admin/categories`, { categories: catsDraft }, { headers: authHeaders() });
      setStatusMsg(`อัปเดตสูตรคำนวณและหมวดสินค้าสดเรียบร้อย (ไม่ต้อง deploy ใหม่)`);
      if (r.data?.config) onConfigUpdated?.(r.data.config);
      await loadAdminState();
    } catch (e) {
      setErrMsg(e?.response?.data?.detail || 'บันทึกสูตรคำนวณไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async (ver) => {
    if (!window.confirm(`ย้อนกลับไปใช้ชุดเรตเวอร์ชัน "${ver}" ทันทีใช่ไหม?`)) return;
    setBusy(true);
    setErrMsg('');
    try {
      const r = await axios.post(`${API}/pricing/admin/rollback/${encodeURIComponent(ver)}`, {}, { headers: authHeaders() });
      setStatusMsg(`ย้อนกลับไปใช้ข้อมูลรุ่น ${ver} แล้ว (เวอร์ชันปัจจุบัน: ${r.data?.config?.version})`);
      await loadAdminState();
    } catch (e) {
      setErrMsg(e?.response?.data?.detail || 'ย้อนเวอร์ชันไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const handleResolveReport = async (repId, status) => {
    setBusy(true);
    try {
      await axios.patch(`${API}/pricing/admin/reports/${repId}`, { status }, { headers: authHeaders() });
      await loadAdminState();
    } catch (e) {
      setErrMsg(e?.response?.data?.detail || 'อัปเดตสถานะรายงานไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const activeCfg = stateData?.config || config;
  const platforms = activeCfg?.platforms || [];
  const categories = activeCfg?.categories || [];
  const pendingQueue = (stateData?.queue || []).filter((q) => q.status === 'pending');
  const openReports = (stateData?.reports || []).filter((r) => r.status === 'open');

  return (
    <div className="prc-panel" data-testid="pricing-admin-panel">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: '#FACC15' }}>
            หลังบ้าน · อัปเดตเรต เพิ่ม/ลบแพลตฟอร์ม และปรับสูตรสด (ไม่ต้อง Deploy ใหม่)
          </h2>
          <div style={{ fontSize: 12.5, color: '#A8A29E', marginTop: 2 }}>
            เวอร์ชันใช้งานจริง: <strong style={{ color: '#FAFAF9' }}>{activeCfg?.version}</strong> · ทุกการแก้ไขบันทึกประวัติและย้อนกลับได้
          </div>
        </div>
        <button type="button" onClick={loadAdminState} disabled={busy || loading} className="prc-btn prc-btn-sm">
          <RefreshCw size={14} /> รีเฟรชข้อมูล
        </button>
      </div>

      <div className="prc-chip-row" style={{ marginBottom: 14 }}>
        <button
          type="button"
          onClick={() => setSubTab('queue')}
          className={`prc-chip ${subTab === 'queue' ? 'is-active' : ''}`}
          data-testid="admin-subtab-queue"
        >
          <ShieldCheck size={14} /> คิวรอตรวจ ({pendingQueue.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('platforms')}
          className={`prc-chip ${subTab === 'platforms' ? 'is-active' : ''}`}
          data-testid="admin-subtab-platforms"
        >
          จัดการแพลตฟอร์ม & เรต ({platforms.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('formulas')}
          className={`prc-chip ${subTab === 'formulas' ? 'is-active' : ''}`}
          data-testid="admin-subtab-formulas"
        >
          ปรับสูตร & เงื่อนไขพิเศษ
        </button>
        <button
          type="button"
          onClick={() => setSubTab('versions')}
          className={`prc-chip ${subTab === 'versions' ? 'is-active' : ''}`}
          data-testid="admin-subtab-versions"
        >
          เวอร์ชัน & แจ้งเรตไม่ตรง ({openReports.length})
        </button>
      </div>

      {statusMsg && (
        <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(34, 197, 94, 0.14)', border: '1px solid rgba(34, 197, 94, 0.4)', color: '#86EFAC', fontSize: 13, marginBottom: 12 }}>
          {statusMsg}
        </div>
      )}
      {errMsg && (
        <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.45)', color: '#FCA5A5', fontSize: 13, marginBottom: 12 }}>
          {errMsg}
        </div>
      )}

      {/* TAB 1: REVIEW QUEUE */}
      {subTab === 'queue' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ padding: 14, borderRadius: 12, background: '#12100E', border: '1px solid #352F29', display: 'flex', flexDirection: 'column', gap: 10 }} data-testid="admin-auto-update-box">
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <strong style={{ color: '#FACC15', fontSize: 14 }}>ตั้งค่าระบบอัปเดตเรตอัตโนมัติ (ทุก 2 สัปดาห์)</strong>
              <span style={{ fontSize: 12, color: '#A8A29E' }}>
                ตรวจล่าสุด: {autoDraft?.last_checked_at || '—'} · รอบถัดไป: {autoDraft?.next_check_at || '—'}
              </span>
            </div>
            {autoDraft?.last_summary && (
              <div style={{ fontSize: 12.5, color: '#D6CFC7' }}>{autoDraft.last_summary}</div>
            )}
            <div className="prc-grid-2">
              <label className="prc-toggle-row">
                <input
                  type="checkbox"
                  checked={autoDraft.enabled !== false}
                  onChange={(e) => setAutoDraft({ ...autoDraft, enabled: e.target.checked })}
                />
                <span>เปิดเช็กเรตอัตโนมัติตามรอบ</span>
              </label>
              <label className="prc-toggle-row">
                <input
                  type="checkbox"
                  checked={autoDraft.auto_apply_safe_diffs !== false}
                  onChange={(e) => setAutoDraft({ ...autoDraft, auto_apply_safe_diffs: e.target.checked })}
                />
                <span>ปรับเรตอัตโนมัติเมื่อต่างน้อย (เกินเกณฑ์ส่งเข้าคิวตรวจ)</span>
              </label>
              <div className="prc-input-group">
                <label className="prc-label">รอบตรวจ (วัน · 14 = ทุก 2 สัปดาห์)</label>
                <input
                  type="number"
                  min="1"
                  max="90"
                  className="prc-input"
                  value={autoDraft.interval_days ?? 14}
                  onChange={(e) => setAutoDraft({ ...autoDraft, interval_days: Number(e.target.value) })}
                />
              </div>
              <div className="prc-input-group">
                <label className="prc-label">เพดานปรับอัตโนมัติสูงสุด (จุด % / pp)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.1"
                  max="15"
                  className="prc-input"
                  value={autoDraft.max_auto_apply_delta_pp ?? 3.0}
                  onChange={(e) => setAutoDraft({ ...autoDraft, max_auto_apply_delta_pp: Number(e.target.value) })}
                />
              </div>
            </div>
            <div>
              <button type="button" onClick={handleSaveAutoUpdate} disabled={busy} className="prc-btn prc-btn-sm">
                บันทึกการตั้งค่าอัปเดตอัตโนมัติ
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div style={{ fontSize: 13, color: '#D6CFC7' }}>
              กติกา: ค่าที่เปลี่ยนไม่เกิน {autoDraft.max_auto_apply_delta_pp ?? 3}% อัปเดตพร้อมสร้างเวอร์ชันย้อนกลับให้ · ถ้าเปลี่ยนผิดปกติจะเข้าคิวรอเจ้าของกดอนุมัติ
            </div>
            <button
              type="button"
              onClick={handleCheckSources}
              disabled={busy}
              className="prc-btn prc-btn-primary"
              data-testid="admin-check-sources-btn"
            >
              <RefreshCw size={14} /> เช็กและอัปเดตเรตตอนนี้
            </button>
          </div>

          {pendingQueue.length === 0 ? (
            <div style={{ padding: 18, borderRadius: 12, background: '#12100E', border: '1px solid #352F29', color: '#A8A29E', fontSize: 13.5 }}>
              ยังไม่มีรายการรอตรวจค้างอยู่ — สามารถกด &quot;เช็กเรตจากแหล่งข้อมูลตอนนี้&quot; หรือรันสคริปต์ <code>pricing_rate_checker.py</code> เพื่อเช็กเทียบประจำวันได้
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {pendingQueue.map((item) => (
                <div key={item.id} style={{ padding: 14, borderRadius: 12, background: '#12100E', border: '1px solid #4A423A' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
                    <div>
                      <strong style={{ color: '#FAFAF9' }}>{item.platform_id}</strong> · หมวด <code>{item.category_id}</code> ({item.seller_type} / {item.field})
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {(item.flags || []).map((f) => (
                        <span key={f} className="prc-badge prc-badge-estimate">{f}</span>
                      ))}
                    </div>
                  </div>
                  <div className="prc-grid-3" style={{ marginTop: 10 }}>
                    <div className="prc-metric-box">
                      <div className="prc-metric-lbl">เรตเดิมบนเว็บ</div>
                      <div className="prc-metric-val">{item.old_value ?? '—'}%</div>
                    </div>
                    <div className="prc-metric-box">
                      <div className="prc-metric-lbl">เรตใหม่ที่ตรวจพบ</div>
                      <div className="prc-metric-val" style={{ color: '#FACC15' }}>{item.proposed_value}%</div>
                    </div>
                    <div className="prc-input-group">
                      <label className="prc-label">แก้เลขก่อนอนุมัติ (ถ้าต้องการ)</label>
                      <input
                        type="number"
                        step="0.01"
                        className="prc-input"
                        placeholder={String(item.proposed_value)}
                        value={queueEdits[item.id] ?? ''}
                        onChange={(e) => setQueueEdits((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      />
                    </div>
                  </div>
                  {item.source_quote && (
                    <div style={{ fontSize: 12.5, color: '#D6CFC7', marginTop: 8 }}>
                      ต้นฉบับ: {item.source_quote}
                    </div>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                    <button type="button" onClick={() => handleApproveQueue(item)} disabled={busy} className="prc-btn prc-btn-primary prc-btn-sm">
                      <CheckCircle2 size={14} /> อนุมัติขึ้นเว็บทันที
                    </button>
                    <button type="button" onClick={() => handleRejectQueue(item.id)} disabled={busy} className="prc-btn prc-btn-danger prc-btn-sm">
                      ปฏิเสธ (คงเรตเดิม)
                    </button>
                    {item.source_url && (
                      <a href={item.source_url} target="_blank" rel="noopener noreferrer" className="prc-btn prc-btn-ghost prc-btn-sm">
                        เปิดหน้าต้นฉบับ
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {(stateData?.snapshots || []).length > 0 && (
            <div style={{ marginTop: 6 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#D6CFC7', marginBottom: 8 }}>
                สถานะการเช็กแหล่งข้อมูลล่าสุด (SHA-256 Archive)
              </div>
              <div className="prc-table-wrap">
                <table className="prc-table">
                  <thead>
                    <tr>
                      <th>แหล่งข้อมูล</th>
                      <th>สถานะ</th>
                      <th>SHA-256</th>
                      <th>ตรวจล่าสุด</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stateData.snapshots.map((sn) => (
                      <tr key={sn.source_id}>
                        <td>{sn.label || sn.source_id}</td>
                        <td>
                          <span className={`prc-badge ${sn.status === 'ok' ? 'prc-badge-profit' : 'prc-badge-loss'}`}>
                            {sn.status} {sn.changed_from_prev ? '(พบการเปลี่ยนแปลง)' : ''}
                          </span>
                        </td>
                        <td><code>{(sn.sha256 || '').slice(0, 12) || '—'}</code></td>
                        <td>{String(sn.checked_at || '').slice(0, 16).replace('T', ' ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: PER-PLATFORM CRUD & RATES */}
      {subTab === 'platforms' && plDraft && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            {platforms.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => { setIsCreating(false); setSelectedId(p.id); }}
                className={`prc-chip ${!isCreating && selectedId === p.id ? 'is-active' : ''}`}
              >
                <PlatformLogo platform={p} size={18} />
                <span>{p.short_name || p.name}{p.enabled === false ? ' (ปิด)' : ''}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => { setIsCreating(true); setPlDraft(emptyNewPlatform()); }}
              className="prc-btn prc-btn-primary prc-btn-sm"
              data-testid="admin-add-platform-btn"
            >
              <Plus size={14} /> เพิ่มแพลตฟอร์มใหม่
            </button>
          </div>

          <div className="prc-grid-3">
            <div className="prc-input-group">
              <label className="prc-label">รหัสช่องทาง (ID)</label>
              <input
                className="prc-input"
                value={plDraft.id}
                disabled={!isCreating}
                placeholder="เช่น line_shopping"
                onChange={(e) => setPlDraft({ ...plDraft, id: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '') })}
              />
            </div>
            <div className="prc-input-group">
              <label className="prc-label">ชื่อช่องทางที่แสดง</label>
              <input
                className="prc-input"
                value={plDraft.name}
                onChange={(e) => setPlDraft({ ...plDraft, name: e.target.value })}
              />
            </div>
            <div className="prc-input-group">
              <label className="prc-label">ชื่อสั้น (บนการ์ด)</label>
              <input
                className="prc-input"
                value={plDraft.short_name || ''}
                onChange={(e) => setPlDraft({ ...plDraft, short_name: e.target.value })}
              />
            </div>
            <div className="prc-input-group">
              <label className="prc-label">กลุ่มช่องทาง</label>
              <select
                className="prc-select"
                value={plDraft.group}
                onChange={(e) => setPlDraft({ ...plDraft, group: e.target.value })}
              >
                <option value="marketplace">มาร์เก็ตเพลส</option>
                <option value="own">ขายเอง</option>
                <option value="delivery">เดลิเวอรี</option>
                <option value="retail">เข้าห้าง / เซเว่น</option>
              </select>
            </div>
            <div className="prc-input-group">
              <label className="prc-label">สูตรคำนวณที่ใช้</label>
              <select
                className="prc-select"
                value={plDraft.formula_type}
                onChange={(e) => setPlDraft({ ...plDraft, formula_type: e.target.value })}
              >
                <option value="marketplace">สูตรหักค่าคอม + ธุรกรรม + ค่าบริการ (มาตรฐาน)</option>
                <option value="delivery_gp_vat">สูตรเดลิเวอรี (GP × 1+VAT)</option>
                <option value="retail_gp_entry">สูตรเข้าห้าง / เซเว่น (GP + ค่าแรกเข้า)</option>
              </select>
            </div>
            <div className="prc-input-group">
              <label className="prc-label">ระดับความน่าเชื่อถือเรต</label>
              <select
                className="prc-select"
                value={plDraft.confidence}
                onChange={(e) => {
                  const lbl = { official: 'ทางการ', press: 'จากข่าว', estimate: 'ประมาณการ' }[e.target.value] || 'ทางการ';
                  setPlDraft({ ...plDraft, confidence: e.target.value, confidence_label: lbl });
                }}
              >
                <option value="official">ทางการ</option>
                <option value="press">จากข่าว</option>
                <option value="estimate">ประมาณการ</option>
              </select>
            </div>
          </div>

          <div className="prc-grid-3">
            <div className="prc-input-group">
              <label className="prc-label">มีผลตั้งแต่ (effective_from)</label>
              <input
                type="date"
                className="prc-input"
                value={(plDraft.effective_from || '').slice(0, 10)}
                onChange={(e) => setPlDraft({ ...plDraft, effective_from: e.target.value })}
              />
            </div>
            <div className="prc-input-group">
              <label className="prc-label">ตรวจล่าสุด (last_checked)</label>
              <input
                type="date"
                className="prc-input"
                value={(plDraft.last_checked || '').slice(0, 10)}
                onChange={(e) => setPlDraft({ ...plDraft, last_checked: e.target.value })}
              />
            </div>
            <div className="prc-input-group">
              <label className="prc-label">ลำดับแสดงผล (sort_order)</label>
              <input
                type="number"
                className="prc-input"
                value={plDraft.sort_order ?? 10}
                onChange={(e) => setPlDraft({ ...plDraft, sort_order: Number(e.target.value) })}
              />
            </div>
          </div>

          <div className="prc-grid-2">
            <label className="prc-toggle-row">
              <input
                type="checkbox"
                checked={plDraft.enabled !== false}
                onChange={(e) => setPlDraft({ ...plDraft, enabled: e.target.checked })}
              />
              <span>เปิดใช้งานช่องทางนี้บนหน้าเว็บ</span>
            </label>
            <label className="prc-toggle-row">
              <input
                type="checkbox"
                checked={Boolean(plDraft.supports_mall)}
                onChange={(e) => setPlDraft({ ...plDraft, supports_mall: e.target.checked })}
              />
              <span>แยกเรต Mall จากร้านทั่วไปได้</span>
            </label>
          </div>

          {plDraft.formula_type !== 'marketplace' ? (
            <div className="prc-grid-2">
              <div className="prc-input-group">
                <label className="prc-label">GP ตั้งต้น (%)</label>
                <input
                  type="number"
                  step="0.1"
                  className="prc-input"
                  value={plDraft.gp_pct_default ?? 30}
                  onChange={(e) => setPlDraft({ ...plDraft, gp_pct_default: Number(e.target.value) })}
                />
              </div>
              {plDraft.formula_type === 'retail_gp_entry' && (
                <div className="prc-input-group">
                  <label className="prc-label">ค่าแรกเข้าตั้งต้น (บาท)</label>
                  <input
                    type="number"
                    className="prc-input"
                    value={plDraft.entry_fee_baht_default ?? 750000}
                    onChange={(e) => setPlDraft({ ...plDraft, entry_fee_baht_default: Number(e.target.value) })}
                  />
                </div>
              )}
            </div>
          ) : (
            <>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: '#FACC15', marginBottom: 8 }}>
                  ค่าคอมมิชชันรายหมวด (15 หมวด · รวม VAT)
                </div>
                <div className="prc-table-wrap">
                  <table className="prc-table">
                    <thead>
                      <tr>
                        <th>หมวดสินค้า</th>
                        <th>ร้านทั่วไป (%)</th>
                        {plDraft.supports_mall && <th>Mall (%)</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {categories.map((c) => (
                        <tr key={c.id}>
                          <td>{c.label} <code>({c.id})</code></td>
                          <td>
                            <input
                              type="number"
                              step="0.01"
                              className="prc-input"
                              style={{ maxWidth: 130 }}
                              value={plDraft.commission?.nonmall?.[c.id] ?? 0}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                setPlDraft((prev) => ({
                                  ...prev,
                                  commission: {
                                    ...prev.commission,
                                    nonmall: { ...(prev.commission?.nonmall || {}), [c.id]: v },
                                  },
                                }));
                              }}
                            />
                          </td>
                          {plDraft.supports_mall && (
                            <td>
                              <input
                                type="number"
                                step="0.01"
                                className="prc-input"
                                style={{ maxWidth: 130 }}
                                value={plDraft.commission?.mall?.[c.id] ?? 0}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  setPlDraft((prev) => ({
                                    ...prev,
                                    commission: {
                                      ...prev.commission,
                                      mall: { ...(prev.commission?.mall || {}), [c.id]: v },
                                    },
                                  }));
                                }}
                              />
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: '#FACC15' }}>
                    ค่าบริการเพิ่มเติมของช่องทาง (Fee Components: ค่าเติบโต / ธุรกรรม / ต่อออร์เดอร์)
                  </div>
                  <button
                    type="button"
                    className="prc-btn prc-btn-sm"
                    onClick={() => setPlDraft((prev) => ({
                      ...prev,
                      fee_components: [
                        ...(prev.fee_components || []),
                        {
                          id: `fee_${(prev.fee_components || []).length + 1}`,
                          label: 'ค่าบริการใหม่',
                          kind: 'percent',
                          base: 'price_after_seller_discount',
                          value: 0,
                          cap_baht: null,
                          optional: false,
                          vat_included: true,
                        },
                      ],
                    }))}
                  >
                    <Plus size={14} /> เพิ่มรายการหัก
                  </button>
                </div>

                {(plDraft.fee_components || []).map((comp, idx) => (
                  <div key={`${comp.id}-${idx}`} style={{ padding: 12, borderRadius: 12, background: '#12100E', border: '1px solid #352F29', marginBottom: 8 }}>
                    <div className="prc-grid-3">
                      <div className="prc-input-group">
                        <label className="prc-label">ชื่อรายการ</label>
                        <input
                          className="prc-input"
                          value={comp.label}
                          onChange={(e) => {
                            const next = [...plDraft.fee_components];
                            next[idx] = { ...comp, label: e.target.value };
                            setPlDraft({ ...plDraft, fee_components: next });
                          }}
                        />
                      </div>
                      <div className="prc-input-group">
                        <label className="prc-label">ชนิด</label>
                        <select
                          className="prc-select"
                          value={comp.kind}
                          onChange={(e) => {
                            const next = [...plDraft.fee_components];
                            next[idx] = { ...comp, kind: e.target.value };
                            setPlDraft({ ...plDraft, fee_components: next });
                          }}
                        >
                          <option value="percent">เปอร์เซ็นต์ (%)</option>
                          <option value="per_order_baht">บาทต่อออร์เดอร์ (หารจำนวนชิ้น)</option>
                        </select>
                      </div>
                      <div className="prc-input-group">
                        <label className="prc-label">ฐานคำนวณ</label>
                        <select
                          className="prc-select"
                          value={comp.base || 'price_after_seller_discount'}
                          onChange={(e) => {
                            const next = [...plDraft.fee_components];
                            next[idx] = { ...comp, base: e.target.value };
                            setPlDraft({ ...plDraft, fee_components: next });
                          }}
                        >
                          <option value="price_after_seller_discount">ราคาขายหลังหักส่วนลดร้าน</option>
                          <option value="customer_payment_plus_platform_discount">ยอดชำระรวมค่าส่ง</option>
                        </select>
                      </div>
                      <div className="prc-input-group">
                        <label className="prc-label">ค่า ({comp.kind === 'percent' ? '%' : 'บาท'})</label>
                        <input
                          type="number"
                          step="0.01"
                          className="prc-input"
                          value={comp.value}
                          onChange={(e) => {
                            const next = [...plDraft.fee_components];
                            next[idx] = { ...comp, value: Number(e.target.value) };
                            setPlDraft({ ...plDraft, fee_components: next });
                          }}
                        />
                      </div>
                      <div className="prc-input-group">
                        <label className="prc-label">เพดานบาท/ชิ้น (เว้นว่างถ้าไม่มี)</label>
                        <input
                          type="number"
                          className="prc-input"
                          value={comp.cap_baht ?? ''}
                          onChange={(e) => {
                            const next = [...plDraft.fee_components];
                            next[idx] = { ...comp, cap_baht: e.target.value === '' ? null : Number(e.target.value) };
                            setPlDraft({ ...plDraft, fee_components: next });
                          }}
                        />
                      </div>
                      <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                        <button
                          type="button"
                          className="prc-btn prc-btn-danger prc-btn-sm"
                          onClick={() => {
                            const next = plDraft.fee_components.filter((_, j) => j !== idx);
                            setPlDraft({ ...plDraft, fee_components: next });
                          }}
                        >
                          <Trash2 size={14} /> ลบรายการนี้
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          <div className="prc-grid-2">
            <div className="prc-input-group">
              <label className="prc-label">ลิงก์แหล่งข้อมูลอ้างอิง</label>
              <input
                className="prc-input"
                value={plDraft.source_url || ''}
                onChange={(e) => setPlDraft({ ...plDraft, source_url: e.target.value })}
              />
            </div>
            <div className="prc-input-group">
              <label className="prc-label">คำอธิบาย / ข้อความจากแหล่งข้อมูล</label>
              <input
                className="prc-input"
                value={plDraft.source_quote || ''}
                onChange={(e) => setPlDraft({ ...plDraft, source_quote: e.target.value })}
              />
            </div>
            <div className="prc-input-group">
              <label className="prc-label">URL โลโก้ช่องทาง (ถ้าเพิ่มช่องทางใหม่)</label>
              <input
                className="prc-input"
                placeholder="https://... (เว้นว่างเพื่อใช้ไอคอนเริ่มต้น)"
                value={plDraft.logo_url || ''}
                onChange={(e) => setPlDraft({ ...plDraft, logo_url: e.target.value })}
              />
            </div>
            <div className="prc-input-group">
              <label className="prc-label">สีประจำช่องทาง (เช่น #FACC15)</label>
              <input
                className="prc-input"
                placeholder="#FACC15"
                value={plDraft.brand_color || ''}
                onChange={(e) => setPlDraft({ ...plDraft, brand_color: e.target.value })}
              />
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button
              type="button"
              onClick={handleSavePlatform}
              disabled={busy}
              className="prc-btn prc-btn-primary"
              data-testid="admin-save-platform-btn"
            >
              <CheckCircle2 size={15} /> {isCreating ? 'สร้างช่องทางใหม่ขึ้นเว็บทันที' : 'บันทึกเรตช่องทางนี้ขึ้นเว็บทันที'}
            </button>
            {!isCreating && (
              <button type="button" onClick={handleDeletePlatform} disabled={busy} className="prc-btn prc-btn-danger">
                <Trash2 size={14} /> ลบช่องทางนี้
              </button>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: FORMULA RULES & SPECIAL CONDITIONS */}
      {subTab === 'formulas' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ fontSize: 13, color: '#D6CFC7' }}>
            ปรับค่าตัวแปรหลักของสูตรคำนวณ (อัตรา VAT, ค่าเริ่มต้น, กติกา ก.พาณิชย์, เงื่อนไขร้านเล็ก) และกดทดสอบความถูกต้องก่อนบันทึกสดได้ทันที
          </div>

          <div className="prc-grid-3">
            <div className="prc-input-group">
              <label className="prc-label">อัตรา VAT (เช่น 0.07)</label>
              <input
                type="number"
                step="0.01"
                className="prc-input"
                value={rulesDraft.vat_rate ?? 0.07}
                onChange={(e) => setRulesDraft({ ...rulesDraft, vat_rate: Number(e.target.value) })}
              />
            </div>
            <div className="prc-input-group">
              <label className="prc-label">ค่าแอดเริ่มต้น (%)</label>
              <input
                type="number"
                step="0.5"
                className="prc-input"
                value={rulesDraft.default_ad_pct ?? 10}
                onChange={(e) => setRulesDraft({ ...rulesDraft, default_ad_pct: Number(e.target.value) })}
              />
            </div>
            <div className="prc-input-group">
              <label className="prc-label">กำไรเริ่มต้น (% ของราคาขาย)</label>
              <input
                type="number"
                step="0.5"
                className="prc-input"
                value={rulesDraft.default_margin_pct ?? 15}
                onChange={(e) => setRulesDraft({ ...rulesDraft, default_margin_pct: Number(e.target.value) })}
              />
            </div>
            <div className="prc-input-group">
              <label className="prc-label">วิธีปัดเศษเริ่มต้น</label>
              <select
                className="prc-select"
                value={rulesDraft.default_rounding || 'nine'}
                onChange={(e) => setRulesDraft({ ...rulesDraft, default_rounding: e.target.value })}
              >
                <option value="nine">ลงท้ายด้วย 9 ตัวถัดไป</option>
                <option value="ceil_baht">ปัดขึ้นเป็นบาท</option>
                <option value="none">ไม่ปัด</option>
              </select>
            </div>
            <div className="prc-input-group">
              <label className="prc-label">วันสิ้นสุดโปร ก.พาณิชย์</label>
              <input
                type="date"
                className="prc-input"
                value={(rulesDraft.moc_promo?.effective_to || '2027-05-31').slice(0, 10)}
                onChange={(e) => setRulesDraft({
                  ...rulesDraft,
                  moc_promo: { ...(rulesDraft.moc_promo || {}), effective_to: e.target.value },
                })}
              />
            </div>
          </div>

          <div className="prc-grid-3">
            {['tiktok_shop', 'shopee', 'lazada'].map((pid) => (
              <div key={pid} className="prc-input-group">
                <label className="prc-label">เพดานโปร ก.พาณิชย์ ({pid}) %</label>
                <input
                  type="number"
                  step="0.01"
                  className="prc-input"
                  value={rulesDraft.moc_promo?.caps_pct?.[pid] ?? 0}
                  onChange={(e) => setRulesDraft({
                    ...rulesDraft,
                    moc_promo: {
                      ...(rulesDraft.moc_promo || {}),
                      caps_pct: { ...(rulesDraft.moc_promo?.caps_pct || {}), [pid]: Number(e.target.value) },
                    },
                  })}
                />
              </div>
            ))}
          </div>

          <div className="prc-grid-2">
            <div className="prc-input-group">
              <label className="prc-label">ข้อความเตือนเมื่อหักรวมเกิน 100%</label>
              <input
                className="prc-input"
                value={rulesDraft.denominator_error_msg || ''}
                onChange={(e) => setRulesDraft({ ...rulesDraft, denominator_error_msg: e.target.value })}
              />
            </div>
            <div className="prc-input-group">
              <label className="prc-label">ข้อความกำกับใต้ผลลัพธ์ทุกหน้า</label>
              <input
                className="prc-input"
                value={rulesDraft.disclaimer_text || ''}
                onChange={(e) => setRulesDraft({ ...rulesDraft, disclaimer_text: e.target.value })}
              />
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button type="button" onClick={handleRunSanity} className="prc-btn">
              <AlertTriangle size={14} /> ทดสอบสูตรทุกช่องทางก่อนบันทึก
            </button>
            <button
              type="button"
              onClick={handleSaveFormulaRules}
              disabled={busy}
              className="prc-btn prc-btn-primary"
              data-testid="admin-save-formulas-btn"
            >
              <CheckCircle2 size={14} /> บันทึกสูตรและหมวดขึ้นเว็บทันที
            </button>
          </div>

          {sanityResult && (
            <div style={{ padding: 12, borderRadius: 12, background: '#12100E', border: `1px solid ${sanityResult.allPassed ? '#22C55E' : '#EF4444'}` }}>
              <div style={{ fontWeight: 700, color: sanityResult.allPassed ? '#86EFAC' : '#FCA5A5', marginBottom: 6 }}>
                ผลทดสอบสูตรไป-กลับ: ผ่าน {sanityResult.passed}/{sanityResult.total} ช่องทาง
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {sanityResult.checks.map((c) => (
                  <span key={c.id} className={`prc-badge ${c.ok ? 'prc-badge-profit' : 'prc-badge-loss'}`}>
                    {c.name}: {c.summary}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: VERSIONS & REPORTS */}
      {subTab === 'versions' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div>
            <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>ประวัติเวอร์ชัน & ย้อนกลับ (Rollback)</h3>
            <div className="prc-table-wrap">
              <table className="prc-table">
                <thead>
                  <tr>
                    <th>เวอร์ชัน</th>
                    <th>วันที่ประกาศ</th>
                    <th>ผู้อนุมัติ</th>
                    <th>บันทึก</th>
                    <th>จัดการ</th>
                  </tr>
                </thead>
                <tbody>
                  {(stateData?.versions || []).map((v) => (
                    <tr key={v.version}>
                      <td><code>{v.version}</code></td>
                      <td>{String(v.published_at || '').slice(0, 16).replace('T', ' ')}</td>
                      <td>{v.approved_by}</td>
                      <td>{v.notes}</td>
                      <td>
                        {v.version === activeCfg?.version ? (
                          <span className="prc-badge prc-badge-profit">กำลังใช้อยู่</span>
                        ) : (
                          <button type="button" onClick={() => handleRollback(v.version)} disabled={busy} className="prc-btn prc-btn-sm">
                            <RotateCcw size={13} /> ย้อนมาใช้รุ่นนี้
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h3 style={{ margin: '0 0 8px', fontSize: 15 }}>แจ้งเตือนจากผู้ใช้ (&quot;เรตนี้ไม่ตรง แจ้งเรา&quot;)</h3>
            {(stateData?.reports || []).length === 0 ? (
              <div style={{ color: '#A8A29E', fontSize: 13 }}>ยังไม่มีรายการแจ้งเรตไม่ตรง</div>
            ) : (
              <div className="prc-table-wrap">
                <table className="prc-table">
                  <thead>
                    <tr>
                      <th>ช่องทาง / หมวด</th>
                      <th>รายละเอียด</th>
                      <th>สถานะ</th>
                      <th>จัดการ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stateData.reports.map((rp) => (
                      <tr key={rp.id}>
                        <td>{rp.channel}{rp.category ? ` · ${rp.category}` : ''}</td>
                        <td>
                          {rp.message}
                          {rp.source_url && <div><a href={rp.source_url} target="_blank" rel="noopener noreferrer" style={{ color: '#38BDF8' }}>{rp.source_url}</a></div>}
                        </td>
                        <td>{rp.status}</td>
                        <td>
                          {rp.status === 'open' && (
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button type="button" onClick={() => handleResolveReport(rp.id, 'resolved')} className="prc-btn prc-btn-primary prc-btn-sm">แก้ไขแล้ว</button>
                              <button type="button" onClick={() => handleResolveReport(rp.id, 'dismissed')} className="prc-btn prc-btn-ghost prc-btn-sm">ปิด</button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
