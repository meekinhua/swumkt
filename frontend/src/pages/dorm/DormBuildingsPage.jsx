import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { RotateCw, Search, X } from 'lucide-react';
import DormLayout, {
  BuildingCard, ChipRow, Empty, Note, PageHead, RoomsSwitch, SkeletonBuildingCard, zoneDot, zoneShort,
} from './DormLayout';
import { API, labelOf, useDormMeta } from './dormApi';
import { breadcrumbJsonLd, campusOf, canonicalUrl, collectionJsonLd } from './dormSeo';

const TYPE = { condo: 'คอนโด', apartment: 'อพาร์ตเมนต์', dorm: 'หอพัก' };
const TYPES = [{ id: '', label: 'ทุกประเภท' }, { id: 'condo', label: 'คอนโด' }, { id: 'apartment', label: 'อพาร์ตเมนต์' }, { id: 'dorm', label: 'หอพัก' }];
const ART = '/dorm/illustrations';
const PAGE_SIZE = 24;

export default function DormBuildingsPage() {
  const meta = useDormMeta();
  // zone and search live in the URL (replace, not push), so back from a building returns to the same list
  const [params, setParams] = useSearchParams();
  const zone = params.get('zone') || '';
  const btype = params.get('type') || '';
  const q = params.get('q') || '';
  const [text, setText] = useState(q);
  // build from the live URL: router navigations render in a transition, so `params` may be a render behind
  const setUrl = (obj) => {
    const n = new URLSearchParams(window.location.search);
    Object.entries(obj).forEach(([k, v]) => (v ? n.set(k, v) : n.delete(k)));
    setParams(n, { replace: true });
  };
  const setZone = (v) => setUrl({ zone: v });
  const setBtype = (v) => setUrl({ type: v });
  const setQ = (v) => { if (v !== (new URLSearchParams(window.location.search).get('q') || '')) setUrl({ q: v }); };
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [err, setErr] = useState(false);
  const [retry, setRetry] = useState(0);
  const [stuck, setStuck] = useState(false);
  const sentinel = useRef(null);
  const loadMoreRef = useRef(null);
  const filterKey = `${zone}|${btype}|${q}`;
  const filterRef = useRef(filterKey);
  filterRef.current = filterKey;

  // search as you type (debounced); the server also matches each building's aliases
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 280);
    return () => clearTimeout(t);
  }, [text]);

  useEffect(() => {
    setLoading(true); setLoadingMore(false); setErr(false);
    const ctl = new AbortController();
    axios.get(`${API}/buildings`, {
      params: {
        compact: 1, sort: 'minutes', limit: PAGE_SIZE, skip: 0,
        ...(zone && { zone }), ...(btype && { type: btype }), ...(q && { q }),
      },
      signal: ctl.signal,
    })
      .then((r) => { setData(r.data); setLoading(false); })
      .catch((e) => { if (!axios.isCancel(e)) { setErr(true); setLoading(false); } });
    return () => ctl.abort();
  }, [zone, btype, q, retry]);

  const loadMore = useCallback(() => {
    if (!data?.has_more || loading || loadingMore) return;
    const reqKey = filterKey;
    const nextSkip = (data.items || []).length;
    setLoadingMore(true);
    axios.get(`${API}/buildings`, {
      params: {
        compact: 1, sort: 'minutes', limit: PAGE_SIZE, skip: nextSkip,
        ...(zone && { zone }), ...(btype && { type: btype }), ...(q && { q }),
      },
    })
      .then((r) => {
        if (filterRef.current !== reqKey) return;
        setData((prev) => {
          if (!prev) return r.data;
          const seen = new Set((prev.items || []).map((x) => x.slug));
          const merged = [...(prev.items || []), ...(r.data.items || []).filter((x) => !seen.has(x.slug))];
          return { ...r.data, items: merged, has_more: Boolean(r.data.has_more) };
        });
      })
      .catch(() => {})
      .finally(() => { setLoadingMore(false); });
  }, [data, loading, loadingMore, filterKey, zone, btype, q]);

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || !data?.has_more || loading || loadingMore || !('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) loadMore();
    }, { rootMargin: '400px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [data?.has_more, loading, loadingMore, loadMore]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting), { rootMargin: '-57px 0px 0px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const zones = [{ id: '', label: 'ทุกโซน' }, ...(meta?.zones || []).map((z) => ({ id: z.id, label: zoneShort(z.label), dot: zoneDot(z.id) }))];
  const clear = () => { setText(''); setUrl({ q: '', zone: '', type: '' }); };
  const visibleItems = data?.items || null;
  const total = data?.total ?? (visibleItems ? visibleItems.length : 0);

  let body;
  if (err && !visibleItems) {
    body = (
      <Empty title="โหลดรายชื่อตึกไม่สำเร็จ" art={`${ART}/bldg-condo-2.svg`}
             action={<button type="button" className="dm-btn dm-btn-tint" onClick={() => setRetry((n) => n + 1)}><RotateCw size={17} aria-hidden="true" />ลองอีกครั้ง</button>}>
        เน็ตอาจหลุดไปแป๊บหนึ่ง ลองโหลดใหม่ได้เลย
      </Empty>
    );
  } else if (!visibleItems) {
    body = <div className="dm-bgrid" aria-busy="true" aria-label="กำลังโหลด">{[0, 1, 2, 3, 4, 5].map((i) => <SkeletonBuildingCard key={i} tall />)}</div>;
  } else if (visibleItems.length) {
    body = (
      <div className={`dm-bgrid ${loading ? 'is-stale' : ''}`} aria-busy={loading}>
        {visibleItems.map((b, i) => (
          <BuildingCard key={b.slug} b={b} tall i={Math.min(i, 6)} priceFrom={b.price_from}
                        sub={[TYPE[b.type], zoneShort(labelOf(meta?.zones, b.zone))].filter(Boolean).join(', ')} />
        ))}
      </div>
    );
  } else {
    body = (
      <Empty title={q ? `ไม่เจอตึก “${q}”` : 'ยังไม่มีตึกตรงเงื่อนไขนี้'} art={`${ART}/bldg-apartment.svg`} className={loading ? 'is-stale' : ''}
             action={<button type="button" className="dm-btn dm-btn-tint" onClick={clear}>ดูทุกตึก</button>}>
        ตึกที่ไม่มีในคู่มือ ยัง<Link to="/dorm/post">ลงประกาศ</Link>โดยพิมพ์ชื่อตึกเองได้
      </Empty>
    );
  }

  const bCamp = campusOf(meta);
  const zLabel = zone ? zoneShort(labelOf(meta?.zones, zone)) : '';
  const bTitle = zLabel ? `รีวิวหอพักและคอนโด โซน${zLabel} ใกล้ ${bCamp.name_th}` : `รีวิวตึก หอพัก และคอนโดรอบ ${bCamp.name_th}`;
  const bDesc = `เปรียบเทียบรีวิวตึก คอนโด อพาร์ตเมนต์รอบ ${bCamp.name_th} (${bCamp.area_th}) พร้อมเวลาเดินทาง ช่วงราคา และห้องว่างจริง`;
  const bCanon = canonicalUrl('/dorm/buildings', ['zone']);

  return (
    <DormLayout title={bTitle} description={bDesc} canonical={bCanon} jsonLd={[collectionJsonLd(bTitle, bDesc, bCanon), breadcrumbJsonLd([{ name: `หาห้อง หาเมท ${bCamp.short_th}`, path: '/dorm' }, { name: 'รีวิวตึก', path: '/dorm/buildings' }])]}>
      <PageHead title="รีวิวตึก" action={<RoomsSwitch current="buildings" zone={zone} />} className="dm-rooms-head" />

      <div ref={sentinel} className="dm-strip-sentinel" aria-hidden="true" />
      <div className={`dm-strip dm-bstrip ${stuck ? 'is-stuck' : ''}`}>
        <div className="dm-search-input dm-bsearch">
          <Search size={17} aria-hidden="true" />
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="ค้นชื่อตึก" aria-label="ค้นชื่อตึก" enterKeyHint="search"
                 onKeyDown={(e) => { if (e.key === 'Enter') { setQ(text.trim()); e.currentTarget.blur(); } }} />
          {text && <button type="button" className="dm-bsearch-x" onClick={() => setText('')} aria-label="ล้างคำค้น"><X size={16} aria-hidden="true" /></button>}
        </div>
        <div style={{ display: 'grid', gap: 8, minWidth: 0 }}>
          <ChipRow options={TYPES} value={btype} onChange={setBtype} label="ประเภทที่พัก" className="dm-bzones" />
          <ChipRow options={zones} value={zone} onChange={setZone} label="โซน" className="dm-bzones" />
        </div>
      </div>

      <div className="dm-countline">
        <span className="dm-count">{visibleItems ? <><b>{total}</b> ตึก{total > 1 && <span className="dm-muted dm-small">เรียงจากใกล้ มศว</span>}</> : <span className="dm-muted">กำลังโหลด</span>}{loading && visibleItems && <i className="dm-spin" aria-hidden="true" />}</span>
      </div>

      {body}
      {visibleItems && visibleItems.length > 0 && (
        <>
          <div ref={loadMoreRef} className="dm-loadmore-sentinel" aria-hidden="true" />
          {(data?.has_more || total > PAGE_SIZE) && (
            <div className="dm-loadmore">
              <span className="dm-loadmore-meta">
                {data?.has_more
                  ? `แสดง ${visibleItems.length} จาก ${total} ตึก`
                  : `แสดงครบทั้งหมด ${total} ตึกแล้ว`}
              </span>
              {data?.has_more && (
                <button type="button" className="dm-btn dm-btn-quiet" onClick={loadMore} disabled={loadingMore} data-testid="dorm-buildings-load-more">
                  {loadingMore ? <><i className="dm-spin" aria-hidden="true" />กำลังโหลดเพิ่ม...</> : 'โหลดตึกเพิ่ม'}
                </button>
              )}
            </div>
          )}
        </>
      )}

      <Note className="dm-bnote">
        ข้อมูลตั้งต้นสรุปจากแชทกลุ่ม OpenChat ยังไม่ได้ยืนยันทุกข้อ เวลาเดินทางเป็นค่าประมาณ ถ้าเคยอยู่ตึกไหน ช่วยรีวิวให้รุ่นน้องได้เลย
      </Note>
    </DormLayout>
  );
}
