import React from 'react';
import { Plus, Trash2, Users } from 'lucide-react';

export const EMPTY_MEMBER = () => ({ student_id: '', name: '', role: '' });

export const seedMembers = (initialSub, user) => {
  const existing = initialSub?.payload?.members;
  if (Array.isArray(existing) && existing.length > 0) {
    return existing.map((m) => ({
      student_id: m?.student_id || '',
      name: m?.name || '',
      role: m?.role || '',
    }));
  }
  return [{
    student_id: initialSub?.student_id || '',
    name: initialSub?.student_name || user?.fullName || user?.full_name || '',
    role: '',
  }];
};

/** Compact reusable group-member roster (Row 1 = lead submitter; zero duplicate typing). */
export default function GroupMembersField({
  members = [],
  onChange,
  maxMembers = 6,
  locked = false,
  showSizePills = false,
  section = '',
  onSectionChange,
  rolePlaceholder = 'หน้าที่ (ถ้ามี)',
}) {
  const rows = members.length ? members : [EMPTY_MEMBER()];

  const resize = (targetCount) => {
    const n = Math.max(1, Math.min(maxMembers, targetCount));
    if (n === rows.length) return;
    if (n > rows.length) {
      const extra = Array.from({ length: n - rows.length }, EMPTY_MEMBER);
      onChange([...rows, ...extra]);
    } else {
      onChange(rows.slice(0, n));
    }
  };

  const patchRow = (idx, patch) => {
    const next = [...rows];
    next[idx] = { ...next[idx], ...patch };
    onChange(next);
  };

  const removeRow = (idx) => {
    if (rows.length <= 1) return;
    onChange(rows.filter((_, i) => i !== idx));
  };

  return (
    <div style={{ display: 'grid', gap: 10 }} data-testid="cw-members-field">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <span className="cw-pill cw-pill--dark">
            <Users size={13} /> สมาชิก ({rows.length} คน)
          </span>
          {showSizePills && [1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              disabled={locked}
              onClick={() => resize(n)}
              data-testid={`zbs-size-${n}`}
              className={`cw-pill ${rows.length === n ? 'cw-pill--primary' : 'cw-pill--neutral'}`}
              style={{
                border: 0,
                cursor: 'pointer',
                padding: '6px 12px',
                fontSize: 13,
                background: rows.length === n ? '#C8102E' : undefined,
                color: rows.length === n ? '#fff' : undefined,
              }}
            >
              {n} คน
            </button>
          ))}
        </div>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <span style={{ color: 'var(--ink-3)', fontWeight: 600 }}>Section / กลุ่ม:</span>
          <input
            className="cw-input"
            style={{ width: 150, padding: '6px 10px' }}
            disabled={locked}
            value={section}
            onChange={(e) => onSectionChange?.(e.target.value)}
            placeholder="เช่น B01 / กลุ่ม 3"
            data-testid="cw-section-input"
          />
        </label>
      </div>

      <div style={{ display: 'grid', gap: 8 }}>
        {rows.map((m, idx) => (
          <div
            key={idx}
            className="cw-three"
            style={{
              background: '#FAF9F6',
              padding: 10,
              borderRadius: 12,
              border: '1px solid var(--rule, rgba(10,10,10,0.12))',
              alignItems: 'end',
            }}
            data-testid={`cw-member-row-${idx}`}
          >
            <label className="cw-field">
              <span className="cw-label" style={{ fontSize: 12.5 }}>
                {idx === 0 ? 'คนที่ 1 (ตัวแทนส่ง) · รหัสนิสิต *' : `คนที่ ${idx + 1} · รหัสนิสิต *`}
              </span>
              <input
                className="cw-input"
                disabled={locked}
                value={m.student_id || ''}
                onChange={(e) => patchRow(idx, { student_id: e.target.value })}
                placeholder="6610901..."
                data-testid={`cw-member-id-${idx}`}
              />
            </label>

            <label className="cw-field">
              <span className="cw-label" style={{ fontSize: 12.5 }}>ชื่อ-นามสกุล *</span>
              <input
                className="cw-input"
                disabled={locked}
                value={m.name || ''}
                onChange={(e) => patchRow(idx, { name: e.target.value })}
                placeholder="ชื่อ-นามสกุลจริง"
                data-testid={`cw-member-name-${idx}`}
              />
            </label>

            <div style={{ display: 'flex', gap: 6, alignItems: 'end' }}>
              <label className="cw-field" style={{ flex: 1 }}>
                <span className="cw-label" style={{ fontSize: 12.5 }}>หน้าที่ / หมายเหตุ</span>
                <input
                  className="cw-input"
                  disabled={locked}
                  value={m.role || ''}
                  onChange={(e) => patchRow(idx, { role: e.target.value })}
                  placeholder={rolePlaceholder}
                  data-testid={`cw-member-role-${idx}`}
                />
              </label>
              {!locked && rows.length > 1 && (
                <button
                  type="button"
                  className="cw-btn cw-btn--quiet cw-btn--sm"
                  onClick={() => removeRow(idx)}
                  title="ลบสมาชิกคนนี้"
                  data-testid={`cw-remove-member-${idx}`}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {!locked && rows.length < maxMembers && (
        <div>
          <button
            type="button"
            className="cw-btn cw-btn--quiet cw-btn--sm"
            onClick={() => resize(rows.length + 1)}
            data-testid="cw-add-member-btn"
          >
            <Plus size={14} /> เพิ่มสมาชิกในกลุ่ม
          </button>
        </div>
      )}
    </div>
  );
}
