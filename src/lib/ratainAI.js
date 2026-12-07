// Integrasi API resmi Rata.in YOLO11s ONNX (handover v1.1)
export const AI_URL = import.meta.env.VITE_RATAIN_AI_URL || 'https://rataindeploy.onrender.com';
export const SEVERITY_COLORS = { Ringan: '#27AE60', Sedang: '#E67E22', Berat: '#C0392B' };
const rank = { Ringan: 1, Sedang: 2, Berat: 3 };

export function imageDataUrlToFile(dataUrl) {
  if (typeof dataUrl !== 'string' || !/^data:image\/(png|jpeg|webp);base64,/.test(dataUrl)) {
    throw new Error('Foto harus JPG, PNG, atau WEBP. Silakan unggah ulang foto.');
  }
  const [head, b64] = dataUrl.split(',');
  const mime = head.slice(5).split(';')[0];
  const bytes = Uint8Array.from(atob(b64), char => char.charCodeAt(0));
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) {
    throw new Error('Foto harus berukuran antara 1 byte dan 10 MB.');
  }
  return new File([bytes], `jalan.${mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1]}`, { type: mime });
}

export async function detectRoadDamage(imageDataUrl, { signal } = {}) {
  const file = imageDataUrlToFile(imageDataUrl);
  const form = new FormData();
  form.append('file', file);
  const qs = new URLSearchParams({ conf: '0.35', iou: '0.45', agnostic_nms: 'true' });
  // Content-Type sengaja tidak disetel: browser mengatur multipart boundary.
  const res = await fetch(`${AI_URL}/v1/detect?${qs}`, { method: 'POST', body: form, signal });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = Array.isArray(data.detail) ? data.detail.map(x => x.msg).join(', ') : data.detail;
    throw new Error(typeof detail === 'string' ? detail : `API AI gagal (HTTP ${res.status}).`);
  }
  if (data.status !== 'success' || !Array.isArray(data.detections) || !data.summary) {
    throw new Error('Format hasil API AI tidak sesuai dokumentasi.');
  }
  return data;
}

export function summarizeDetections(data) {
  const detections = data.detections || [];
  if (!detections.length) return null;
  const severity = detections.reduce((best, x) =>
    (rank[x.severity_level] || 0) > (rank[best] || 0) ? x.severity_level : best, 'Ringan');
  // Representasi laporan: ambil deteksi paling parah, lalu confidence tertinggi.
  const primary = [...detections].sort((a, b) =>
    (rank[b.severity_level] || 0) - (rank[a.severity_level] || 0) || b.confidence - a.confidence)[0];
  const labels = { Pothole: 'Lubang Jalan', 'Alligator Cracking': 'Retak Kulit Buaya',
    'Lateral Cracking': 'Retak Melintang', 'Longitudinal Cracking': 'Retak Memanjang' };
  return {
    damage: labels[primary.damage_type] || primary.damage_type || 'Kerusakan Jalan',
    severity,
    aiSummary: data.summary,
    aiDetections: detections,
    aiModelVersion: data.model_version,
  };
}
