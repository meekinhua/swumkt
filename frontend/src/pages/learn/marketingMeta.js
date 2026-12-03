import { youtubeId } from '@/components/SlideMedia';

export const TRACK_META = {
  academic: { label: 'การตลาดวิชาการ', short: 'วิชาการ', bg: '#EFF6FF', fg: '#1D4ED8', border: '#BFDBFE' },
  practical: { label: 'ภาคปฏิบัติผู้ประกอบการ · SME', short: 'ผู้ประกอบการ · SME', bg: '#FFF7ED', fg: '#C2410C', border: '#FED7AA' },
  both: { label: 'แกนหลัก · วิชาการ × ผู้ประกอบการ', short: 'วิชาการ × SME', bg: '#FEF2F2', fg: '#B91C1C', border: '#FECACA' },
};

const PRACTICAL_CATS = ['SME', 'PRICING', 'DIGITAL', 'METRIC', 'RETENTION', 'PRACTICAL', 'ผู้ประกอบการ'];

export function inferTrack(post) {
  if (!post) return 'academic';
  if (post.track && TRACK_META[post.track]) return post.track;
  const cat = String(post.category || '').toUpperCase();
  const slug = String(post.slug || '').toLowerCase();
  if (slug === 'marketing' || slug === 'video-marketing-101') return 'both';
  if (PRACTICAL_CATS.some((k) => cat.includes(k)) || slug.startsWith('sme-') || slug.includes('-sme')) {
    return 'practical';
  }
  return 'academic';
}

export function extractYoutubeId(post) {
  if (!post) return null;
  if (post.video_url) {
    const id = youtubeId(post.video_url);
    if (id) return id;
  }
  const yt = (post.media || []).find((m) => m?.kind === 'youtube' && m?.src);
  return yt ? youtubeId(yt.src) : null;
}

export function youtubeThumbUrl(ytId) {
  return ytId ? `https://img.youtube.com/vi/${ytId}/hqdefault.jpg` : null;
}

export const TOOL_CTA_MAP = {
  brand_equity: {
    eyebrow: 'FREE RESEARCH TOOL · BRAND EQUITY',
    title: 'วัดความแข็งแรงแบรนด์ของคุณตามกรอบ Aaker ฟรี',
    desc: 'เปลี่ยนทฤษฎีเป็นตัวเลขจริง — สร้างแบบสอบถาม Brand Health Check, ส่งเก็บข้อมูลตลาด, แล้วดูคะแนน Awareness · Perceived Quality · Identity vs Image · Loyalty ได้ทันทีโดยไม่ต้องคำนวณเอง',
    cta: 'เปิดใช้ Brand Health Check →',
    path: '/brand-equity',
    secondaryCta: 'ดูคลังวิจัยแบรนด์ไทย 36 หมวด (Showcase) →',
    secondaryPath: '/showcase',
  },
  conjoint: {
    eyebrow: 'FREE RESEARCH TOOL · CONJOINT & WTP',
    title: 'ทดสอบราคาและฟีเจอร์ที่ลูกค้า "ยอมจ่ายจริง" ก่อนลงมือผลิต',
    desc: 'ออกแบบ Choice-Based Conjoint (D-Optimal Design) ดูค่า Willingness to Pay (WTP) และ Market Share Simulator เพื่อตั้งราคาโดยไม่ต้องแข่งลดราคาสู้คู่แข่ง',
    cta: 'เปิดใช้ Conjoint Analysis →',
    path: '/market-research/conjoint-analysis',
    secondaryCta: 'ดูเครื่องมือวิจัยทั้งหมด →',
    secondaryPath: '/market-research',
  },
  cjm: {
    eyebrow: 'FREE RESEARCH TOOL · CUSTOMER JOURNEY',
    title: 'ค้นหาจุดที่ลูกค้าหลุดมือระหว่างทางก่อนยอดขายตก',
    desc: 'สร้างแผนที่ประสบการณ์ลูกค้า (Customer Journey Map) วิเคราะห์ Pain Point ทุก Touchpoint ตั้งแต่ค้นหาจนถึงหลังการขายและซื้อซ้ำ',
    cta: 'เปิดใช้ Customer Journey →',
    path: '/market-research/customer-journey',
    secondaryCta: 'ดูเครื่องมือวิจัยทั้งหมด →',
    secondaryPath: '/market-research',
  },
  value_lab: {
    eyebrow: 'FREE RESEARCH TOOL · CUSTOMER VALUE',
    title: 'วัดสมดุลคุณค่าเทียบราคา (Customer Value) ในมุมมองลูกค้า',
    desc: 'รู้ชัดว่าลูกค้ารู้สึกคุ้มหรือแพงตรงไหน เพื่อให้ผู้ประกอบการปรับข้อเสนอและมาร์จิ้นได้อย่างมีหลักฐานทางสถิติรองรับ',
    cta: 'เปิดใช้ Customer Value Lab →',
    path: '/market-research/customer-value',
    secondaryCta: 'ดูเครื่องมือวิจัยทั้งหมด →',
    secondaryPath: '/market-research',
  },
  default: {
    eyebrow: 'SWU MARKETING LAB · OPEN PLATFORM',
    title: 'แพลตฟอร์มการตลาดของ มศว — เรียนรู้ทฤษฎี ฝึกจากวิดีโอ และวิจัยตลาดฟรี',
    desc: 'พัฒนาโดยคณาจารย์สาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ รวมองค์ความรู้วิชาการ การตลาด SME ภาคปฏิบัติ และเครื่องมือวิจัยตลาดให้ทดลองใช้จริงฟรี',
    cta: 'ลองใช้เครื่องมือวิจัยฟรี →',
    path: '/market-research',
    secondaryCta: 'ดูวิดีโอสอนการตลาด →',
    secondaryPath: '/learn/videos',
  },
};

export function getToolCta(post, overrides = null) {
  const slug = String(post?.slug || '').toLowerCase();
  let key = 'default';
  if (post?.related_tool && TOOL_CTA_MAP[post.related_tool]) key = post.related_tool;
  else if (slug.includes('conjoint') || slug.includes('pricing') || slug.includes('4ps') || slug.includes('stp')) key = 'conjoint';
  else if (slug.includes('journey') || slug.includes('funnel') || slug.includes('retention')) key = 'cjm';
  else if (slug.includes('metric') || slug.includes('value')) key = 'value_lab';
  else if (slug.includes('brand') || slug.includes('swot') || slug === 'marketing') key = 'brand_equity';
  const base = TOOL_CTA_MAP[key] || TOOL_CTA_MAP.default;
  const ov = overrides && typeof overrides === 'object' ? overrides[key] : null;
  return ov && typeof ov === 'object' ? { ...base, ...ov } : base;
}

export const MARKETING_PILLAR_GROUPS = [
  {
    key: 'academic',
    eyebrow: 'ACADEMIC MARKETING · ทฤษฎีและการวิจัย',
    title: 'การตลาดเชิงวิชาการ & การวิจัยตลาด',
    desc: 'ปูฐานทฤษฎีมาตรฐานสากล (Kotler · Aaker · Trout & Ries) เชื่อมตรงกับระเบียบวิธีวิจัยตลาดและเครื่องมือวิเคราะห์ข้อมูลจริง เหมาะสำหรับนิสิต นักวิจัย และนักวางกลยุทธ์',
    badge: TRACK_META.academic,
    links: [
      { label: 'การตลาดคืออะไร? (Pillar Guide วิชาการ × SME)', to: '/learn/marketing', tag: 'PILLAR' },
      { label: '4Ps & 7Ps ส่วนประสมทางการตลาด', to: '/learn/4ps-marketing-mix', tag: 'CORE' },
      { label: 'STP Marketing (Segmentation · Targeting · Positioning)', to: '/learn/segmentation-targeting', tag: 'STRATEGY' },
      { label: 'SWOT Analysis & TOWS Matrix เชิงกลยุทธ์', to: '/learn/swot-analysis', tag: 'STRATEGY' },
      { label: 'Brand Equity ตามกรอบ David Aaker', to: '/learn/brand-equity', tag: 'BRAND' },
      { label: 'คลังวิจัยแบรนด์ไทย & Brand Image Monitor', to: '/showcase', tag: 'SHOWCASE' },
      { label: '7 วิธีวิจัยตลาด & Conjoint Analysis', to: '/learn/conjoint-analysis', tag: 'RESEARCH' },
    ],
    ctaLabel: 'ลองเครื่องมือวิจัยตลาดวิชาการ →',
    ctaTo: '/market-research',
  },
  {
    key: 'practical',
    eyebrow: 'PRACTICAL MARKETING · การตลาดผู้ประกอบการ & SME',
    title: 'การตลาดภาคปฏิบัติสำหรับผู้ประกอบการ',
    desc: 'คัดเฉพาะสิ่งที่เจ้าของธุรกิจใช้สร้างยอดขายและกำไรได้จริง — ตั้งแต่วางแผน 1 หน้า ตั้งราคาไม่ตัดราคา ทำ Funnel ออนไลน์ วัดผล CAC/LTV จนถึงสร้างลูกค้าประจำ',
    badge: TRACK_META.practical,
    links: [
      { label: 'แผนการตลาด 1 หน้า (SME Playbook)', to: '/learn/sme-marketing-playbook', tag: 'PLAYBOOK' },
      { label: 'กลยุทธ์ตั้งราคา & วิธีหนีสงครามตัดราคา', to: '/learn/pricing-strategy-sme', tag: 'PRICING' },
      { label: 'Digital Marketing Funnel (SEO · Social · LINE OA)', to: '/learn/digital-marketing-funnel', tag: 'FUNNEL' },
      { label: 'สร้างแบรนด์ SME งบจำกัดให้ลูกค้ายอมจ่ายแพงกว่า', to: '/learn/sme-brand-building', tag: 'BRAND' },
      { label: 'ส่องภาพลักษณ์แบรนด์ไทย 36 หมวด (Showcase & Radar)', to: '/showcase', tag: 'BRAND RADAR' },
      { label: 'วัดผลการตลาดด้วย CAC, LTV, Conversion & ROAS', to: '/learn/marketing-metrics-cac-ltv', tag: 'METRICS' },
      { label: 'เปลี่ยนขาจรเป็นลูกค้าประจำ (Retention & CRM)', to: '/learn/customer-retention-crm', tag: 'CRM' },
    ],
    ctaLabel: 'ดูวิดีโอสอนการตลาดภาคปฏิบัติ →',
    ctaTo: '/learn/videos',
  },
];

export const HOME_FAQ_ITEMS = [
  {
    q: 'การตลาด (Marketing) คืออะไร ต่างจากการขายหรือการยิงแอดอย่างไร?',
    a: 'การตลาดคือกระบวนการสร้าง สื่อสาร และส่งมอบคุณค่าให้ตรงกับความต้องการของลูกค้าเป้าหมายอย่างยั่งยืน เพื่อทำให้ลูกค้ารู้จัก เชื่อมั่น และยอมซื้อซ้ำ ส่วนการขายและโฆษณาเป็นเพียงส่วนปลายทางของการสื่อสารเท่านั้น หากเข้าใจลูกค้าและวางตำแหน่งแบรนด์ถูกต้อง การขายจะง่ายขึ้นและลดการพึ่งพาลดราคา',
  },
  {
    q: 'ผู้ประกอบการ SME เริ่มทำการตลาดควรเริ่มจากอะไรเป็นลำดับแรก?',
    a: 'เริ่มจาก 3 ขั้นคือ (1) กำหนดกลุ่มลูกค้าเป้าหมายให้แคบและชัดด้วย STP (2) ออกแบบข้อเสนอและแพ็กเกจราคาที่ให้กำไรจริงแทนการตัดราคา และ (3) วาง Digital Funnel เชื่อม SEO/วิดีโอ/โซเชียลเข้าสู่ช่องทางปิดการขายอย่าง LINE OA พร้อมวัด CAC และ LTV ทุกสัปดาห์ (ดูรายละเอียดได้ในคู่มือ SME Marketing Playbook)',
  },
  {
    q: 'ระหว่างสายวิชาการ (STP, 4Ps, Brand Equity) กับการตลาดออนไลน์ภาคปฏิบัติ เกี่ยวข้องกันอย่างไร?',
    a: 'ทฤษฎีวิชาการคือเข็มทิศที่ทำให้ไม่เสียเงินยิงแอดผิดกลุ่ม เช่น STP บอกว่าต้องพูดกับใคร 4Ps บอกว่าต้องปรับสินค้า-ราคา-ช่องทางอย่างไรให้สอดคล้อง และ Brand Equity ใช้วัดว่าเงินตลาดที่ลงไปสะสมเป็นความน่าเชื่อถือระยะยาวหรือไม่',
  },
  {
    q: 'วิดีโอสอนการตลาดใน SWU MKT Academy เหมาะกับใคร และมีค่าใช้จ่ายไหม?',
    a: 'เปิดให้เรียนฟรีทุกคน ทั้งนิสิตนักศึกษาที่ต้องการปูพื้นฐานทฤษฎีอย่างเข้าใจง่าย และผู้ประกอบการ/นักการตลาดที่อยากได้วิธีตั้งราคา สร้างแบรนด์ และวางกลยุทธ์แบบนำไปใช้ได้ทันที ที่หน้า /learn/videos',
  },
  {
    q: 'อยากเปรียบเทียบภาพลักษณ์แบรนด์ไทยและดูงานวิจัย Brand Equity จริง ดูได้ที่ไหน?',
    a: 'สามารถเข้าไปดูที่หน้า Showcase วิจัยแบรนด์ (/showcase) ซึ่งรวมทั้งผลสำรวจ Brand Equity ตามกรอบ David Aaker, Conjoint Analysis และระบบ Brand Image Monitor 36 หมวดธุรกิจ 269 แบรนด์ไทยที่ดึงสัญญาณจากข่าวออนไลน์ Pantip App Store และ Wikipedia แบบเปิดสาธารณะ',
  },
  {
    q: 'เจ้าของธุรกิจหรือนักศึกษาสามารถทดลองทำวิจัยตลาดบนเว็บ SWU MKT ได้ฟรีจริงหรือไม่?',
    a: 'ใช้ได้ฟรีจริงทุกเครื่องมือ ได้แก่ Brand Health Check (วัดคุณค่าแบรนด์ตามกรอบ Aaker), Conjoint Analysis (ทดสอบราคาและความเต็มใจจ่าย WTP), Customer Journey Map และ Survey Builder โดยไม่เสียค่าซอฟต์แวร์วิจัยตลาด',
  },
];
