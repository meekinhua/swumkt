import axios from 'axios';

export const BACKEND_ORIGIN = (process.env.REACT_APP_BACKEND_URL || '').replace(/\/$/, '');
export const CW_API = `${BACKEND_ORIGIN}/api/coursework`;

export const authHdrs = (token) => (token ? { headers: { Authorization: `Bearer ${token}` } } : {});

export const cwErrMsg = (e, fallback = 'เกิดข้อผิดพลาด กรุณาลองใหม่') => {
  const d = e?.response?.data?.detail;
  if (Array.isArray(d)) return d.map((x) => x.msg || x).join(', ');
  return d || e?.message || fallback;
};

// ---------------- API calls ----------------

export const fetchFacultyCourses = (facultySlug, token) =>
  axios.get(`${CW_API}/faculty/${encodeURIComponent(facultySlug)}`, authHdrs(token)).then((r) => r.data);

export const fetchCourseDetail = (courseSlug, token) =>
  axios.get(`${CW_API}/courses/${encodeURIComponent(courseSlug)}`, authHdrs(token)).then((r) => r.data);

export const createCourse = (body, token) =>
  axios.post(`${CW_API}/courses`, body, authHdrs(token)).then((r) => r.data);

export const updateCourse = (courseSlug, body, token) =>
  axios.put(`${CW_API}/courses/${encodeURIComponent(courseSlug)}`, body, authHdrs(token)).then((r) => r.data);

export const fetchMySubmission = (courseSlug, token) =>
  axios.get(`${CW_API}/courses/${encodeURIComponent(courseSlug)}/my-submission`, authHdrs(token)).then((r) => r.data);

export const saveMySubmission = (courseSlug, body, token) =>
  axios.put(`${CW_API}/courses/${encodeURIComponent(courseSlug)}/my-submission`, body, authHdrs(token)).then((r) => r.data);

export const fetchCourseSubmissions = (courseSlug, params, token) =>
  axios.get(`${CW_API}/courses/${encodeURIComponent(courseSlug)}/submissions`, { params, ...authHdrs(token) }).then((r) => r.data);

export const fetchSubmissionDetail = (subId, token) =>
  axios.get(`${CW_API}/submissions/${encodeURIComponent(subId)}`, authHdrs(token)).then((r) => r.data);

export const gradeSubmission = (subId, body, token) =>
  axios.patch(`${CW_API}/submissions/${encodeURIComponent(subId)}/grade`, body, authHdrs(token)).then((r) => r.data);

export const assignPeerCases = (courseSlug, body, token) =>
  axios.post(`${CW_API}/courses/${encodeURIComponent(courseSlug)}/peer-assign`, body, authHdrs(token)).then((r) => r.data);

export const fetchPeerAssignments = (courseSlug, token) =>
  axios.get(`${CW_API}/courses/${encodeURIComponent(courseSlug)}/peer-assignments`, authHdrs(token)).then((r) => r.data);

export const downloadCourseCsv = async (courseSlug, token) => {
  const res = await axios.get(`${CW_API}/courses/${encodeURIComponent(courseSlug)}/export.csv`, {
    responseType: 'blob',
    ...authHdrs(token),
  });
  const blobUrl = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = `${courseSlug}_submissions.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
};

export const downloadGradingPack = async (courseSlug, token, { status = 'all', include_draft = false } = {}) => {
  const res = await axios.get(`${CW_API}/courses/${encodeURIComponent(courseSlug)}/grading-pack`, {
    params: { status, include_draft },
    ...authHdrs(token),
  });
  const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = `grading-pack-${courseSlug}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
};

export const resolveCourseworkMediaUrl = (url) => {
  if (!url || typeof url !== 'string') return '';
  const s = url.trim();
  if (s.startsWith('/api/') && BACKEND_ORIGIN) return `${BACKEND_ORIGIN}${s}`;
  return s;
};

export const compressImageFile = (file, maxDim = 1280, quality = 0.82) => new Promise((resolve, reject) => {
  if (!file) {
    reject(new Error('ไม่พบไฟล์รูป'));
    return;
  }
  const reader = new FileReader();
  reader.onerror = () => reject(new Error('อ่านไฟล์รูปไม่สำเร็จ'));
  reader.onload = () => {
    const img = new Image();
    img.onerror = () => reject(new Error('ไฟล์นี้ไม่ใช่รูปภาพที่รองรับ'));
    img.onload = () => {
      const ratio = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round((img.width || 1) * ratio));
      const h = Math.max(1, Math.round((img.height || 1) * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
});

export const uploadCourseworkImage = (dataUrl, token) =>
  axios.post(`${CW_API}/images`, { data_url: dataUrl }, authHdrs(token)).then((r) => r.data);

// ---------------- URL & Domain helpers ----------------

export const isValidHttpUrl = (url) => {
  if (!url || typeof url !== 'string') return false;
  return /^https?:\/\/\S+$/i.test(url.trim());
};

export const isGoogleDriveUrl = (url) => {
  if (!url || typeof url !== 'string') return false;
  return /https?:\/\/(?:drive|docs)\.google\.com\//i.test(url.trim());
};

export const extractDriveFileId = (url) => {
  if (!url || typeof url !== 'string') return null;
  const s = url.trim();
  const m = s.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)/i)
    || s.match(/drive\.google\.com\/open\?(?:.*&)?id=([A-Za-z0-9_-]+)/i)
    || s.match(/drive\.google\.com\/uc\?(?:.*&)?id=([A-Za-z0-9_-]+)/i);
  return m ? m[1] : null;
};

export const extractYoutubeId = (url) => {
  if (!url || typeof url !== 'string') return null;
  const s = url.trim();
  const m = s.match(
    /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/,
  );
  return m ? m[1] : null;
};

const COMPETITOR_QUOTA = { 1: 2, 2: 3, 3: 3, 4: 4, 5: 5 };
const REVIEW_QUOTA = { 1: 30, 2: 50, 3: 80, 4: 100, 5: 150 };

export const zbs04Quota = (memberCount) => {
  const n = Math.max(1, Math.min(5, Number(memberCount) || 1));
  const samples = n * 5;
  return {
    members: n,
    samples,
    minStrangers: Math.ceil(samples / 2),
    maxSelf: n,
    minCompetitors: COMPETITOR_QUOTA[n] || 5,
    recReviews: REVIEW_QUOTA[n] || 150,
  };
};

export const formatThaiDateTime = (iso) => {
  if (!iso) return 'รออาจารย์กำหนด';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat('th-TH', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return iso;
  }
};

export const deadlineState = (deadlineAt, hardCutoffAt) => {
  const now = Date.now();
  const dl = deadlineAt ? new Date(deadlineAt).getTime() : null;
  const cut = hardCutoffAt ? new Date(hardCutoffAt).getTime() : null;
  if (cut && !Number.isNaN(cut) && now > cut) {
    return { code: 'closed', label: 'ปิดรับส่งงานแล้ว', tone: 'red' };
  }
  if (dl && !Number.isNaN(dl)) {
    const diffDays = Math.ceil((dl - now) / 86400000);
    if (now > dl) {
      return { code: 'late', label: 'เลยกำหนด (ส่งช้า)', tone: 'amber' };
    }
    if (diffDays <= 5) {
      return { code: 'soon', label: `เหลือ ${diffDays} วัน · ${formatThaiDateTime(deadlineAt)}`, tone: 'amber' };
    }
    return { code: 'open', label: `ส่งภายใน ${formatThaiDateTime(deadlineAt)}`, tone: 'green' };
  }
  return { code: 'tba', label: 'ยังไม่กำหนดวันส่ง', tone: 'neutral' };
};

export const STATUS_META = {
  draft: { label: 'แบบร่าง (ยังไม่ส่ง)', tone: 'neutral' },
  submitted: { label: 'ส่งแล้ว', tone: 'green' },
  revision_requested: { label: 'ส่งกลับให้แก้ไข', tone: 'amber' },
  graded: { label: 'ตรวจให้คะแนนแล้ว', tone: 'blue' },
};
