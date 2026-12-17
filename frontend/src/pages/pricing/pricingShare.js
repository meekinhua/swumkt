// Client-only sharing helpers for "ตั้งราคา น่าทำไหม"
// 1) State-in-URL hash (#s=...) so user cost/selling price/profit NEVER touches server logs.
// 2) Client-side Canvas PNG card generator (zero server upload).

const toBase64Url = (str) => {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (b64) => {
  const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
  const std = (b64 + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(std);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
};

export function encodePricingHashUrl(stateObj) {
  if (typeof window === 'undefined') return '';
  const payload = toBase64Url(JSON.stringify(stateObj));
  return `${window.location.origin}/pricing#s=${payload}`;
}

export function decodePricingHashState() {
  if (typeof window === 'undefined') return null;
  const h = window.location.hash || '';
  const match = h.match(/#s=([A-Za-z0-9\-_]+)/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(fromBase64Url(match[1]));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

const wrapTextLines = (ctx, text, maxWidth) => {
  const words = String(text || '').split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
};

export async function renderSummaryPngAndDownload({
  title,
  subtitle,
  rows,
  rateDateLabel,
  version,
  disclaimer,
  filename = 'natummai-pricing-summary.png',
}) {
  const width = 960;
  const rowHeight = 104;
  const headerH = 210;
  const footerH = 165;
  const list = (rows || []).slice(0, 8);
  const height = headerH + Math.max(1, list.length) * rowHeight + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Background (matched to @natummai warm charcoal & signage yellow)
  ctx.fillStyle = '#0E0D0C';
  ctx.fillRect(0, 0, width, height);

  // Top yellow accent stripe
  ctx.fillStyle = '#FACC15';
  ctx.fillRect(0, 0, width, 10);

  // Brand tag
  ctx.fillStyle = '#FACC15';
  ctx.font = 'bold 26px Kanit, Prompt, sans-serif';
  ctx.fillText('SWUMKT × น่าทำไหม · ตั้งราคาขายออนไลน์', 48, 66);

  ctx.fillStyle = '#A8A29E';
  ctx.font = '500 20px Prompt, sans-serif';
  ctx.fillText(`เรตอัปเดตล่าสุด ${rateDateLabel || ''} · รุ่น ${version || ''}`, 48, 102);

  // Main headline & subtitle
  ctx.fillStyle = '#FAFAF9';
  ctx.font = 'bold 34px Kanit, Prompt, sans-serif';
  ctx.fillText(title || 'สรุปราคาขายทุกช่องทาง', 48, 152);

  ctx.fillStyle = '#D6CFC7';
  ctx.font = '500 21px Prompt, sans-serif';
  ctx.fillText(subtitle || '', 48, 186);

  // Rows
  let y = headerH + 8;
  list.forEach((row) => {
    ctx.fillStyle = '#1C1917';
    ctx.strokeStyle = '#352F29';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(48, y, width - 96, rowHeight - 14, 14);
    ctx.fill();
    ctx.stroke();

    // Channel name & tag
    ctx.fillStyle = '#FAFAF9';
    ctx.font = 'bold 24px Prompt, sans-serif';
    ctx.fillText(row.name || '', 72, y + 38);

    ctx.fillStyle = '#A8A29E';
    ctx.font = '500 18px Prompt, sans-serif';
    ctx.fillText(row.meta || '', 72, y + 68);

    // Main price (right-aligned)
    ctx.textAlign = 'right';
    ctx.fillStyle = row.isError ? '#FCA5A5' : '#FACC15';
    ctx.font = 'bold 30px Kanit, Prompt, sans-serif';
    ctx.fillText(row.primaryText || '', width - 72, y + 38);

    ctx.fillStyle = row.isLoss ? '#EF4444' : '#22C55E';
    ctx.font = 'bold 19px Prompt, sans-serif';
    ctx.fillText(row.secondaryText || '', width - 72, y + 68);
    ctx.textAlign = 'left';

    y += rowHeight;
  });

  // Footer disclaimer + attribution
  const fy = height - footerH + 26;
  ctx.fillStyle = '#352F29';
  ctx.fillRect(48, fy - 14, width - 96, 1);

  ctx.fillStyle = '#D6CFC7';
  ctx.font = '500 18px Prompt, sans-serif';
  const discLines = wrapTextLines(ctx, disclaimer || 'เป็นการประมาณจากเรตที่ประกาศ ณ วันที่แสดง ยอดจริงดูที่หลังร้านของคุณ', width - 96);
  discLines.slice(0, 2).forEach((ln, idx) => {
    ctx.fillText(ln, 48, fy + 16 + idx * 26);
  });

  ctx.fillStyle = '#FACC15';
  ctx.font = 'bold 20px Prompt, sans-serif';
  ctx.fillText('คำนวณฟรีที่ swumkt.org/pricing  |  คลิปแกะอาชีพ swumkt.org/natummai', 48, height - 34);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return false;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
