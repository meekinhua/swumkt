import React, { useEffect, useMemo, useState } from 'react';
import { Filter, Layers, Network, Sparkles } from 'lucide-react';

export const ASSOC_CAT_META = {
  attribute: { label: 'คุณสมบัติ / สินค้า / ทำเล', short: 'คุณสมบัติ', color: '#2563EB', bg: '#EFF6FF', border: '#BFDBFE' },
  benefit: { label: 'จุดเด่น & คุณค่า', short: 'จุดเด่น', color: '#059669', bg: '#ECFDF5', border: '#A7F3D0' },
  price_value: { label: 'ราคา & ความคุ้มค่า', short: 'ราคา/คุ้มค่า', color: '#D97706', bg: '#FFFBEB', border: '#FDE68A' },
  experience: { label: 'ประสบการณ์ & รีวิว', short: 'ประสบการณ์', color: '#7C3AED', bg: '#F5F3FF', border: '#DDD6FE' },
  risk_friction: { label: 'ข้อกังวล & ปัญหา', short: 'ข้อกังวล', color: '#DC2626', bg: '#FEF2F2', border: '#FECACA' },
  competitor: { label: 'คู่แข่งที่ถูกเทียบ (vs)', short: 'คู่แข่ง vs', color: '#475569', bg: '#F1F5F9', border: '#CBD5E1' },
};

const SOURCE_LABELS = {
  news: 'Google News TH',
  bing_news: 'Bing News TH',
  pantip: 'Pantip Community',
  global_news: 'Global News EN',
  crisis_news: 'Crisis News (12 ด.)',
  drama_probe: 'Drama / News Probe',
  web: 'Google Web',
  youtube: 'YouTube',
  review: 'Google Review',
  concerns: 'ดีไหม / ปัญหา',
  vs: 'คู่เทียบ vs',
  wiki: 'Wikipedia',
  analyst: 'Analyst Note',
};

const SOURCE_PILL_STYLE = {
  crisis_news: { bg: '#B91C1C', fg: '#FFFFFF', border: '#991B1B' },
  drama_probe: { bg: '#B91C1C', fg: '#FFFFFF', border: '#991B1B' },
  pantip:      { bg: '#F5F3FF', fg: '#5B21B6', border: '#DDD6FE' },
  bing_news:   { bg: '#F0FDFA', fg: '#0F766E', border: '#99F6E4' },
  global_news: { bg: '#F0F9FF', fg: '#0369A1', border: '#BAE6FD' },
};

const SENT_META = {
  positive: { label: 'ภาพบวก', bg: '#ECFDF5', fg: '#047857' },
  neutral: { label: 'กลาง', bg: '#F3F4F6', fg: '#374151' },
  negative: { label: 'ข้อกังวล/ลบ', bg: '#FEF2F2', fg: '#B91C1C' },
};

export function getBrandAssociationNodes(brand) {
  if (!brand) return [];
  const raw = brand.brand_associations?.nodes;
  if (Array.isArray(raw) && raw.length > 0) return raw;

  // Fallback synthesis for older snapshots collected before brand_associations existed
  const nodes = [];
  const seen = new Set();
  const push = (term, category, source, weight, sentiment, evidence) => {
    const t = String(term || '').trim();
    if (!t || seen.has(t.toLowerCase())) return;
    seen.add(t.toLowerCase());
    nodes.push({ term: t, category, sources: [source], source_count: 1, mentions: 1, weight, sentiment, evidence: evidence || t });
  };
  (brand.associations?.competitors || []).slice(0, 4).forEach((c) => push(`vs ${c}`, 'competitor', 'vs', 74, 'neutral', `Google Compare: ${c}`));
  (brand.associations?.web || []).slice(0, 6).forEach((w) => push(w, 'attribute', 'web', 68, 'neutral', w));
  (brand.associations?.youtube || []).slice(0, 4).forEach((y) => push(y, 'experience', 'youtube', 60, 'neutral', y));
  (brand.associations?.concerns || []).slice(0, 4).forEach((c) => push(c, 'risk_friction', 'concerns', 58, 'negative', c));
  return nodes;
}

const truncateLabel = (str, max = 18) => {
  const s = String(str || '').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

const BrandAssociationMap = ({ brands = [], selectedBrand, onSelectBrand, associationLandscape }) => {
  const [viewMode, setViewMode] = useState('mindmap'); // 'mindmap' | 'pop_pod'
  const [catFilter, setCatFilter] = useState('all');
  const [activeNodeTerm, setActiveNodeTerm] = useState('');

  const allNodes = useMemo(() => getBrandAssociationNodes(selectedBrand), [selectedBrand]);
  const filteredNodes = useMemo(
    () => (catFilter === 'all' ? allNodes : allNodes.filter((n) => n.category === catFilter)),
    [allNodes, catFilter],
  );

  useEffect(() => {
    setActiveNodeTerm(filteredNodes[0]?.term || '');
  }, [selectedBrand?.key, catFilter, filteredNodes]);

  const activeNode = useMemo(
    () => filteredNodes.find((n) => n.term === activeNodeTerm) || filteredNodes[0] || null,
    [filteredNodes, activeNodeTerm],
  );

  // Lay out top 12 nodes on two gentle concentric ellipses for clear SVG readability,
  // capping any single category at 4 nodes when viewing 'all' so the mind map stays balanced.
  const radialNodes = useMemo(() => {
    let visible;
    if (catFilter === 'all') {
      visible = [];
      const counts = {};
      for (const nd of filteredNodes) {
        const c = nd.category || 'attribute';
        if ((counts[c] || 0) >= 4) continue;
        counts[c] = (counts[c] || 0) + 1;
        visible.push(nd);
        if (visible.length >= 12) break;
      }
      if (visible.length < 8) {
        const used = new Set(visible.map((x) => x.term));
        for (const nd of filteredNodes) {
          if (used.has(nd.term)) continue;
          visible.push(nd);
          if (visible.length >= 12) break;
        }
      }
    } else {
      visible = filteredNodes.slice(0, 12);
    }
    const n = visible.length;
    const cx = 320;
    const cy = 220;
    return visible.map((node, i) => {
      const angle = (i / Math.max(1, n)) * Math.PI * 2 - Math.PI / 2;
      const ring = i % 2 === 0 ? 1 : 0.78;
      const rx = 216 * ring;
      const ry = 152 * ring;
      const x = Math.round(cx + Math.cos(angle) * rx);
      const y = Math.round(cy + Math.sin(angle) * ry);
      const r = Math.round(13 + ((node.weight || 40) / 100) * 11);
      return { ...node, x, y, r, meta: ASSOC_CAT_META[node.category] || ASSOC_CAT_META.attribute };
    });
  }, [filteredNodes, catFilter]);

  // POP / POD fallback if landscape missing
  const landscape = useMemo(() => {
    if (associationLandscape?.shared_themes?.length || Object.keys(associationLandscape?.unique_by_brand || {}).length) {
      return associationLandscape;
    }
    const termMap = {};
    brands.forEach((b) => {
      getBrandAssociationNodes(b).forEach((nd) => {
        const k = String(nd.term || '').toLowerCase();
        if (!k) return;
        if (!termMap[k]) termMap[k] = { term: nd.term, category: nd.category, brand_keys: [], brand_names: [], weights: [] };
        if (!termMap[k].brand_keys.includes(b.key)) {
          termMap[k].brand_keys.push(b.key);
          termMap[k].brand_names.push(b.short_name || b.name);
          termMap[k].weights.push(nd.weight || 50);
        }
      });
    });
    const shared = Object.values(termMap)
      .filter((x) => x.brand_keys.length >= 2)
      .map((x) => ({ ...x, brand_count: x.brand_keys.length, avg_weight: Math.round(x.weights.reduce((a, c) => a + c, 0) / x.weights.length) }))
      .sort((a, b) => b.brand_count - a.brand_count || b.avg_weight - a.avg_weight)
      .slice(0, 10);
    const sharedSet = new Set(shared.map((s) => s.term.toLowerCase()));
    const uniqueByBrand = {};
    brands.forEach((b) => {
      const nodes = getBrandAssociationNodes(b);
      const uniq = nodes.filter((n) => !sharedSet.has(String(n.term || '').toLowerCase()));
      uniqueByBrand[b.key] = (uniq.length >= 2 ? uniq : nodes).slice(0, 4);
    });
    return { shared_themes: shared, unique_by_brand: uniqueByBrand };
  }, [associationLandscape, brands]);

  if (!selectedBrand) return null;

  const brandColor = selectedBrand.color || '#2563EB';
  const wikiDesc = selectedBrand.brand_associations?.wiki_description;
  const filteredNoiseCount = selectedBrand.brand_associations?.filtered_noise_count || 0;

  return (
    <div className="card-modern" style={{ padding: 24, minWidth: 0 }} data-testid="bm-association-map">
      {/* Header + View Mode Switch */}
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: 14, marginBottom: 16 }}>
        <div>
          <span className="meta" style={{ fontSize: 11, color: '#D91E2A' }}>
            ● BRAND ASSOCIATION NETWORK · ภาพจำแบรนด์จากข้อมูลรอบตัว
          </span>
          <h3 className="serif" style={{ fontSize: 22, margin: '4px 0 4px' }}>
            Brand Association รอบตัว {selectedBrand.short_name || selectedBrand.name}
          </h3>
          <p style={{ fontSize: 13, color: 'var(--ink-3)', margin: 0 }}>
            สกัดคำและแนวคิดที่เชื่อมโยงกับแบรนด์จากพาดหัวข่าวไทย, Google Web & YouTube Suggest, รีวิว, คู่เทียบ <code>vs</code>, ข้อสงสัย และ Wikipedia
            {wikiDesc ? ` · (${wikiDesc})` : ''}
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {filteredNoiseCount > 0 && (
            <span
              data-testid="bm-assoc-noise-badge"
              className="chip"
              style={{ fontSize: 11, background: '#ECFDF5', color: '#065F46', borderColor: '#A7F3D0' }}
            >
              กรอง Noise ออกแล้ว {filteredNoiseCount} คำ
            </span>
          )}
          <button
            type="button"
            onClick={() => setViewMode('mindmap')}
            data-testid="bm-assoc-mode-mindmap"
            className={`btn-pill ${viewMode === 'mindmap' ? 'btn-pill--dark' : 'btn-pill--ghost'}`}
            style={{ fontSize: 12, padding: '7px 14px' }}
          >
            <Network size={14} /> แผนภาพ Mind Map ({allNodes.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('pop_pod')}
            data-testid="bm-assoc-mode-pop-pod"
            className={`btn-pill ${viewMode === 'pop_pod' ? 'btn-pill--dark' : 'btn-pill--ghost'}`}
            style={{ fontSize: 12, padding: '7px 14px' }}
          >
            <Layers size={14} /> เทียบ POP vs POD ทั้งกลุ่ม
          </button>
        </div>
      </div>

      {/* Brand Selector Pills */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
        {brands.map((b) => {
          const active = b.key === selectedBrand.key;
          return (
            <button
              key={b.key}
              type="button"
              onClick={() => onSelectBrand && onSelectBrand(b.key)}
              data-testid={`bm-assoc-brand-${b.key}`}
              style={{
                padding: '5px 12px',
                borderRadius: 999,
                fontSize: 12,
                border: active ? `1.5px solid ${b.color || '#111827'}` : '1px solid var(--rule)',
                background: active ? (b.color || '#111827') : '#fff',
                color: active ? '#fff' : 'var(--ink-1)',
                cursor: 'pointer',
                fontWeight: active ? 600 : 500,
              }}
            >
              {b.short_name || b.name}
            </button>
          );
        })}
      </div>

      {viewMode === 'mindmap' ? (
        <div data-testid="bm-assoc-mindmap">
          {/* Category Filter Pills */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14, alignItems: 'center' }}>
            <span style={{ fontSize: 11.5, color: 'var(--ink-3)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Filter size={12} /> หมวดภาพจำ:
            </span>
            <button
              type="button"
              onClick={() => setCatFilter('all')}
              style={{
                padding: '4px 10px', borderRadius: 999, fontSize: 11.5, cursor: 'pointer',
                border: catFilter === 'all' ? '1.5px solid #111827' : '1px solid var(--rule)',
                background: catFilter === 'all' ? '#111827' : '#fff',
                color: catFilter === 'all' ? '#fff' : 'var(--ink-2)',
              }}
            >
              ทั้งหมด ({allNodes.length})
            </button>
            {Object.entries(ASSOC_CAT_META).map(([catKey, cm]) => {
              const cnt = allNodes.filter((n) => n.category === catKey).length;
              if (!cnt) return null;
              const on = catFilter === catKey;
              return (
                <button
                  key={catKey}
                  type="button"
                  onClick={() => setCatFilter(catKey)}
                  data-testid={`bm-assoc-cat-${catKey}`}
                  style={{
                    padding: '4px 10px', borderRadius: 999, fontSize: 11.5, cursor: 'pointer',
                    border: `1px solid ${on ? cm.color : cm.border}`,
                    background: on ? cm.color : cm.bg,
                    color: on ? '#fff' : cm.color,
                    fontWeight: 500,
                  }}
                >
                  {cm.short} ({cnt})
                </button>
              );
            })}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 330px), 1fr))', gap: 18, alignItems: 'start' }}>
            {/* Radial Mind Map SVG */}
            <div style={{ background: '#FAF8F5', border: '1px solid var(--rule)', borderRadius: 12, padding: 10, minWidth: 0 }}>
              <svg viewBox="0 0 640 440" style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label={`Brand Association Mind Map for ${selectedBrand.short_name}`}>
                {/* Subtle guide rings */}
                <ellipse cx="320" cy="220" rx="168" ry="118" fill="none" stroke="#E5E7EB" strokeDasharray="4 4" />
                <ellipse cx="320" cy="220" rx="220" ry="154" fill="none" stroke="#E5E7EB" strokeDasharray="3 5" />

                {/* Connecting Spokes */}
                {radialNodes.map((nd) => {
                  const selected = activeNode?.term === nd.term;
                  const sw = selected ? 2.8 : 1.1 + ((nd.weight || 40) / 100) * 1.4;
                  return (
                    <line
                      key={`line-${nd.term}`}
                      x1="320"
                      y1="220"
                      x2={nd.x}
                      y2={nd.y}
                      stroke={selected ? nd.meta.color : '#CBD5E1'}
                      strokeWidth={sw}
                      strokeOpacity={selected ? 0.95 : 0.72}
                    />
                  );
                })}

                {/* Outer Association Nodes */}
                {radialNodes.map((nd) => {
                  const selected = activeNode?.term === nd.term;
                  const label = truncateLabel(nd.term, 18);
                  const boxW = Math.max(84, Math.min(148, label.length * 6.5 + 16));
                  const labelY = nd.y >= 220 ? nd.y + nd.r + 14 : nd.y - nd.r - 8;
                  return (
                    <g
                      key={nd.term}
                      onClick={() => setActiveNodeTerm(nd.term)}
                      style={{ cursor: 'pointer' }}
                      data-testid={`bm-assoc-node-${nd.term.slice(0, 20)}`}
                    >
                      <circle
                        cx={nd.x}
                        cy={nd.y}
                        r={nd.r}
                        fill={nd.meta.bg}
                        stroke={nd.meta.color}
                        strokeWidth={selected ? 3 : 1.8}
                      />
                      <text
                        x={nd.x}
                        y={nd.y + 4}
                        textAnchor="middle"
                        fontSize="10.5"
                        fontWeight="700"
                        fill={nd.meta.color}
                      >
                        {Math.round(nd.weight)}
                      </text>
                      {nd.source_count >= 2 && (
                        <circle cx={nd.x + nd.r - 2} cy={nd.y - nd.r + 2} r="5" fill="#111827" stroke="#fff" strokeWidth="1.2" />
                      )}
                      <rect
                        x={nd.x - boxW / 2}
                        y={labelY - 11}
                        width={boxW}
                        height={16}
                        rx="6"
                        fill={selected ? nd.meta.color : '#FFFFFF'}
                        fillOpacity="0.94"
                        stroke={selected ? nd.meta.color : '#E2E8F0'}
                        strokeWidth="1"
                      />
                      <text
                        x={nd.x}
                        y={labelY}
                        textAnchor="middle"
                        fontSize="10.5"
                        fontWeight={selected ? '700' : '600'}
                        fill={selected ? '#FFFFFF' : '#1E293B'}
                      >
                        {label}
                      </text>
                    </g>
                  );
                })}

                {/* Center Brand Hub */}
                <g>
                  <circle cx="320" cy="220" r="52" fill={brandColor} fillOpacity="0.14" />
                  <circle cx="320" cy="220" r="42" fill={brandColor} stroke="#FFFFFF" strokeWidth="3" />
                  <text x="320" y="216" textAnchor="middle" fontSize="13" fontWeight="800" fill="#FFFFFF">
                    {truncateLabel(selectedBrand.short_name || selectedBrand.name, 14)}
                  </text>
                  <text x="320" y="233" textAnchor="middle" fontSize="10" fontWeight="600" fill="#FFFFFF" fillOpacity="0.92">
                    Index {selectedBrand.scores?.image_index?.toFixed(1) ?? '—'}
                  </text>
                </g>
              </svg>
              <div style={{ fontSize: 11, color: 'var(--ink-3)', textAlign: 'center', marginTop: 4 }}>
                คลิกที่วงกลมเพื่อดูหลักฐานจากแหล่งข่าว/คำค้น · จุดสีดำ = พบตรงกัน ≥ 2 แหล่งข้อมูล (Corroborated)
              </div>
            </div>

            {/* Evidence Card & Full Clickable Node List */}
            <div style={{ display: 'grid', gap: 12, minWidth: 0 }}>
              {activeNode && (
                <div
                  data-testid="bm-assoc-evidence"
                  style={{
                    border: `1.5px solid ${(ASSOC_CAT_META[activeNode.category] || ASSOC_CAT_META.attribute).border}`,
                    background: '#FFFFFF',
                    borderRadius: 12,
                    padding: 16,
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                    <span style={{
                      fontSize: 11, fontWeight: 700, padding: '3px 9px', borderRadius: 999,
                      background: (ASSOC_CAT_META[activeNode.category] || ASSOC_CAT_META.attribute).bg,
                      color: (ASSOC_CAT_META[activeNode.category] || ASSOC_CAT_META.attribute).color,
                    }}>
                      {(ASSOC_CAT_META[activeNode.category] || ASSOC_CAT_META.attribute).label}
                    </span>
                    <span style={{
                      fontSize: 11, padding: '2px 8px', borderRadius: 999,
                      background: (SENT_META[activeNode.sentiment] || SENT_META.neutral).bg,
                      color: (SENT_META[activeNode.sentiment] || SENT_META.neutral).fg,
                    }}>
                      {(SENT_META[activeNode.sentiment] || SENT_META.neutral).label} · แรงยึดโยง {Math.round(activeNode.weight)}/100
                    </span>
                  </div>

                  <div className="serif" style={{ fontSize: 21, fontWeight: 700, marginBottom: 8 }}>
                    “{activeNode.term}”
                  </div>

                  <div style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 8 }}>
                    หลักฐานจากข้อมูลรอบตัว ({activeNode.mentions || 1} สัญญาณ):
                  </div>
                  <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 8, padding: '9px 12px', fontSize: 13, color: 'var(--ink-1)', marginBottom: 10 }}>
                    {activeNode.evidence || activeNode.term}
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <span style={{ fontSize: 11, fontFamily: 'var(--mono)', color: 'var(--ink-3)' }}>แหล่งข้อมูล:</span>
                    {(activeNode.sources || []).map((src) => {
                      const ps = SOURCE_PILL_STYLE[src] || { bg: '#111827', fg: '#FFFFFF', border: '#111827' };
                      return (
                        <span
                          key={src}
                          className="chip"
                          style={{
                            fontSize: 11,
                            background: ps.bg,
                            color: ps.fg,
                            borderColor: ps.border,
                          }}
                        >
                          {SOURCE_LABELS[src] || src}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Compact List of All Extracted Associations */}
              <div style={{ background: '#FFFFFF', border: '1px solid var(--rule)', borderRadius: 12, padding: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
                  คำเชื่อมโยงทั้งหมด ({filteredNodes.length} คำ · คลิกเพื่อดูหลักฐาน)
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {filteredNodes.map((nd) => {
                    const cm = ASSOC_CAT_META[nd.category] || ASSOC_CAT_META.attribute;
                    const on = activeNode?.term === nd.term;
                    return (
                      <button
                        key={nd.term}
                        type="button"
                        onClick={() => setActiveNodeTerm(nd.term)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: 999,
                          fontSize: 11.5,
                          cursor: 'pointer',
                          border: `1px solid ${on ? cm.color : cm.border}`,
                          background: on ? cm.color : cm.bg,
                          color: on ? '#fff' : cm.color,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                        }}
                      >
                        <span>{nd.term}</span>
                        <span style={{ opacity: 0.75, fontFamily: 'var(--mono)', fontSize: 10 }}>
                          {Math.round(nd.weight)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* MODE 2: POP vs POD ACROSS INDUSTRY */
        <div style={{ display: 'grid', gap: 18 }} data-testid="bm-assoc-pop-pod">
          {/* POP: Shared Category Themes */}
          <div style={{ background: '#FAF8F5', border: '1px solid var(--rule)', borderRadius: 12, padding: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <Sparkles size={15} color="#2563EB" />
              <strong style={{ fontSize: 15 }}>Points of Parity (POP) · ภาพจำร่วมของตลาดที่หลายแบรนด์มีเหมือนกัน</strong>
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: '0 0 12px' }}>
              หัวข้อและคุณสมบัติที่ถูกพูดถึงหรือค้นหาร่วมกันตั้งแต่ 2 แบรนด์ขึ้นไปในอุตสาหกรรมนี้
            </p>
            {(landscape.shared_themes || []).length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>ยังไม่พบคำเชื่อมโยงที่ซ้ำกันข้ามแบรนด์ในกลุ่มนี้</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 10 }}>
                {landscape.shared_themes.map((th) => {
                  const cm = ASSOC_CAT_META[th.category] || ASSOC_CAT_META.attribute;
                  return (
                    <div key={th.term} style={{ background: '#fff', border: '1px solid var(--rule)', borderRadius: 10, padding: '10px 12px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                        <strong style={{ fontSize: 13 }}>{th.term}</strong>
                        <span style={{ fontSize: 10.5, padding: '2px 7px', borderRadius: 99, background: cm.bg, color: cm.color }}>
                          {th.brand_count} แบรนด์
                        </span>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        {(th.brand_names || []).map((bn, idx) => (
                          <span key={idx} className="chip" style={{ fontSize: 10.5 }}>{bn}</span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* POD: Unique Differentiation per Brand */}
          <div>
            <strong style={{ fontSize: 15, display: 'block', marginBottom: 10 }}>
              Points of Difference (POD) · ภาพจำเฉพาะตัวที่สร้างความต่างของแต่ละแบรนด์
            </strong>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 250px), 1fr))', gap: 12 }}>
              {brands.map((b) => {
                const podList = landscape.unique_by_brand?.[b.key] || getBrandAssociationNodes(b).slice(0, 4);
                return (
                  <div
                    key={b.key}
                    onClick={() => { onSelectBrand && onSelectBrand(b.key); setViewMode('mindmap'); }}
                    style={{
                      background: '#fff',
                      border: b.key === selectedBrand.key ? `1.5px solid ${b.color || '#111827'}` : '1px solid var(--rule)',
                      borderRadius: 12,
                      padding: 14,
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: 14 }}>
                        <span style={{ width: 10, height: 10, borderRadius: 99, background: b.color || '#2563EB' }} />
                        {b.short_name || b.name}
                      </span>
                      <span style={{ fontSize: 11, fontFamily: 'var(--mono)', color: 'var(--ink-3)' }}>
                        {b.scores?.image_index?.toFixed(1)}
                      </span>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {podList.map((nd, idx) => {
                        const cm = ASSOC_CAT_META[nd.category] || ASSOC_CAT_META.attribute;
                        return (
                          <span key={idx} style={{
                            fontSize: 11.5, padding: '3px 8px', borderRadius: 999,
                            background: cm.bg, color: cm.color, border: `1px solid ${cm.border}`,
                          }}>
                            {nd.term}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default BrandAssociationMap;
