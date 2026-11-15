import { useEffect, useMemo, useRef, useState } from 'react';
import { detectRoadDamage, summarizeDetections, SEVERITY_COLORS } from '../../lib/ratainAI';

function DetectionCanvas({ image, result }) {
  const canvasRef = useRef(null);
  useEffect(() => {
    if (!image || !result || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const img = new Image();
    let cancelled = false;
    img.onload = () => {
      if (cancelled) return;
      const w = img.naturalWidth, h = img.naturalHeight;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const sx = w / (result.image_resolution?.width || w);
      const sy = h / (result.image_resolution?.height || h);
      const lineWidth = Math.max(3, Math.round(w * 0.004));
      const fontSize = Math.max(13, Math.round(w * 0.016));
      ctx.font = `bold ${fontSize}px sans-serif`;
      const labels = [];
      for (const det of result.detections) {
        if (!det.bbox) continue;
        const { x1, y1, x2, y2 } = det.bbox;
        const x = x1 * sx, y = y1 * sy, width = (x2 - x1) * sx, height = (y2 - y1) * sy;
        const color = SEVERITY_COLORS[det.severity_level] || '#2980B9';
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.strokeRect(x, y, width, height);
        const name = `${det.damage_type} (${det.severity_level}) ${(100 * det.confidence).toFixed(1)}%`;
        const labelW = Math.min(w, ctx.measureText(name).width + 12);
        const labelH = fontSize + 12;
        const labelX = Math.max(0, Math.min(x, w - labelW));
        let labelY = Math.max(0, y - labelH);
        const intersects = (a, b) => !(a.x + a.w <= b.x || a.x >= b.x + b.w || a.y + a.h <= b.y || a.y >= b.y + b.h);
        while (labels.some(b => intersects({x:labelX,y:labelY,w:labelW,h:labelH}, b)) && labelY + labelH * 2 <= h) {
          labelY += labelH + 2;
        }
        labels.push({ x: labelX, y: labelY, w: labelW, h: labelH });
        ctx.fillStyle = color;
        ctx.fillRect(labelX, labelY, labelW, labelH);
        ctx.fillStyle = '#fff';
        ctx.fillText(name, labelX + 6, labelY + fontSize + 1, labelW - 8);
      }
    };
    img.src = image;
    return () => { cancelled = true; img.onload = null; };
  }, [image, result]);
  return <canvas ref={canvasRef} role="img" aria-label="Foto jalan dengan kotak hasil deteksi AI" className="w-full h-auto rounded-xl border border-grey-1" />;
}

export default function AnalysisStep({ onNext, onPrev, onData, reportData }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const summary = useMemo(() => result ? summarizeDetections(result) : null, [result]);
  const image = reportData?.image;

  useEffect(() => {
    if (!image) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    let active = true;
    setLoading(true);
    setError('');
    setResult(null);
    detectRoadDamage(image, { signal: controller.signal })
      .then(data => { if (active) setResult(data); })
      .catch(err => { if (active) setError(err.name === 'AbortError'
        ? 'Analisis terlalu lama. Periksa koneksi atau coba lagi.'
        : err.message || 'Gagal menghubungi API AI.'); })
      .finally(() => { if (active) setLoading(false); clearTimeout(timeout); });
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [image, retry]);

  return (
    <div className="bg-white rounded-3xl shadow-sm border border-grey-1 p-5 md:p-10 flex flex-col w-full text-left">
      <h2 className="text-lg md:text-[24px] font-bold text-black mb-1 md:mb-2">AI Analisis Kerusakan</h2>
      <p className="text-xs md:text-[15px] text-grey-2 mb-4 md:mb-6 leading-relaxed">
        Foto dianalisis otomatis menggunakan model Rata.in YOLO11s. Hasil akan dilampirkan sebelum laporan dikirim.
      </p>

      {!image && <p role="alert" className="p-4 rounded-xl bg-soft-red text-red mb-4">Foto belum tersedia. Kembali ke Upload Foto.</p>}
      {loading && (
        <div role="status" className="rounded-2xl border border-grey-1 p-8 text-center mb-5">
          <div className="w-12 h-12 border-4 border-soft-green border-t-green rounded-full animate-spin mx-auto mb-4" />
          <p className="font-bold text-black">Menganalisis foto jalan...</p>
          <p className="text-sm text-grey-2">Mengirim foto ke layanan AI, mohon tunggu.</p>
        </div>
      )}
      {error && <div role="alert" className="p-4 border border-red bg-soft-red rounded-xl text-red mb-4">
        <p className="font-bold">Analisis gagal</p><p className="text-sm mt-1">{error}</p>
        <button type="button" onClick={() => setRetry(x => x + 1)} className="underline font-semibold mt-2">Coba analisis lagi</button>
      </div>}

      {result && !loading && (
        <>
          <DetectionCanvas image={image} result={result}/>
          {summary ? (
            <div className="mt-4 p-4 md:p-6 rounded-2xl border border-grey-1 bg-grey-light/30 mb-5">
              <h3 className="font-bold text-black text-base mb-3">Hasil Deteksi AI</h3>
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-white border border-grey-1 p-2 md:p-4 text-center"><p className="text-[10px] md:text-xs text-grey-2">Jenis dominan</p><p className="text-xs md:text-sm font-bold text-black">{summary.damage}</p></div>
                <div className="rounded-xl p-2 md:p-4 text-white text-center" style={{ backgroundColor: SEVERITY_COLORS[summary.severity] }}><p className="text-[10px] md:text-xs">Keparahan</p><p className="font-bold text-xs md:text-base">{summary.severity}</p></div>
                <div className="rounded-xl bg-white border border-grey-1 p-2 md:p-4 text-center"><p className="text-[10px] md:text-xs text-grey-2">Skor prioritas</p><p className="font-bold text-base">{result.summary.priority_score ?? '-'}</p></div>
              </div>
              <p className="mt-3 text-sm text-grey-2">{result.summary.urgency_status} · {result.summary.total_defects} titik terdeteksi</p>
              <p className="mt-1 text-xs text-grey-2">Model: {result.model_version} · Inferensi: {Math.round(result.inference_time_ms || 0)} ms</p>
              <div className="mt-4 space-y-2">
                {result.detections.map((det, i) => <div key={i} className="bg-white rounded-lg border border-grey-1 px-3 py-2 text-xs md:text-sm flex justify-between gap-2">
                  <span>{det.damage_type} — {det.severity_level}</span><span className="font-bold">{(det.confidence * 100).toFixed(1)}%</span>
                </div>)}
              </div>
            </div>
          ) : (
            <div className="mt-4 p-4 rounded-xl border border-grey-1 bg-grey-light mb-5">
              <p className="font-bold">Tidak ada kerusakan terdeteksi</p>
              <p className="text-sm text-grey-2">Model tidak menemukan objek di atas ambang confidence 0,35. Gunakan foto lain jika kerusakan terlihat jelas.</p>
              <button type="button" onClick={() => setRetry(x=>x+1)} className="text-green underline font-semibold mt-2">Analisis ulang</button>
            </div>
          )}
        </>
      )}
      <div className="flex flex-col md:flex-row gap-3 mt-3">
        <button type="button" onClick={onPrev} className="md:w-1/3 py-3 border border-grey-1 rounded-xl font-bold text-black">Kembali</button>
        <button type="button" disabled={!summary || loading} onClick={() => { onData(summary); onNext(); }}
          className={`flex-1 py-3 md:py-4 rounded-xl font-bold text-white ${summary && !loading ? 'bg-green hover:opacity-90' : 'bg-grey-1 cursor-not-allowed'}`}>
          Lanjut ke Konfirmasi
        </button>
      </div>
    </div>
  );
}
