// File: src/pages/Map.jsx
import Navbar from "../components/layout/Navbar";
import { useEffect, useMemo, useState } from "react";
import { MapContainer, TileLayer, Marker, Popup, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api } from "../lib/api";

// Batas perkiraan wilayah administratif Batam dan pulau-pulau sekitarnya.
// Sesuaikan koordinat bila cakupan wilayah aplikasi berbeda.
const BATAM_CENTER = [1.125, 104.055];
const BATAM_BOUNDS = L.latLngBounds(
  [0.92, 103.72], // barat daya
  [1.25, 104.32], // timur laut
);

const MARKER_COLORS = {
  Berat: "#DD4343",
  Sedang: "#F47C20",
  Ringan: "#2EAF5D",
};

const icons = Object.fromEntries(
  Object.entries(MARKER_COLORS).map(([severity, color]) => [
    severity,
    L.divIcon({
      className: "ratain-damage-marker",
      html: `<svg width="30" height="40" viewBox="0 0 32 42" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="M16 0C7.16 0 0 7.16 0 16c0 11 16 26 16 26s16-15 16-26C32 7.16 24.84 0 16 0Z" fill="${color}" stroke="white" stroke-width="1.5"/>
        <path d="M14.5 9h3v8h-3V9zm0 11h3v3h-3v-3z" fill="white"/>
      </svg>`,
      iconSize: [30, 40],
      iconAnchor: [15, 40],
      popupAnchor: [0, -34],
    }),
  ]),
);

const fallbackIcon = L.divIcon({
  className: "ratain-damage-marker",
  html: '<span style="display:block;width:18px;height:18px;border-radius:50%;background:#6B7280;border:2px solid white"></span>',
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});

function MapFocus({ coords }) {
  const map = useMap();
  useEffect(() => {
    if (!coords) return;
    const point = L.latLng(coords.latitude, coords.longitude);
    if (BATAM_BOUNDS.contains(point)) {
      map.flyTo(point, Math.max(map.getZoom(), 15), { duration: 0.8 });
    }
  }, [map, coords]);
  // Perbaiki ukuran ketika layout berpindah dari mobile ke desktop.
  useEffect(() => {
    const resize = () => map.invalidateSize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [map]);
  return null;
}

const MapView = ({ className, coords, reports }) => (
  <div className={`relative overflow-hidden ${className}`}>
    <MapContainer
      center={BATAM_CENTER}
      zoom={13}
      minZoom={11}
      maxZoom={18}
      maxBounds={BATAM_BOUNDS}
      maxBoundsViscosity={1.0}
      scrollWheelZoom
      className="w-full h-full z-0"
    >
      <TileLayer
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      />
      <MapFocus coords={coords} />
      {reports.map((report) => (
        <Marker
          key={report.id}
          position={[report.latitude, report.longitude]}
          icon={icons[report.severity] || fallbackIcon}
        >
          <Popup>
            <div className="min-w-40 text-sm">
              <strong>{report.street || "Lokasi tidak diketahui"}</strong>
              <div>{report.damage || "Kerusakan jalan"}</div>
              <div>Tingkat: {report.severity || "Belum ditentukan"}</div>
              <div>Status: {report.status || "Laporan Dikirim"}</div>
            </div>
          </Popup>
        </Marker>
      ))}
    </MapContainer>
    <div className="absolute bottom-3 left-3 z-[400] flex flex-wrap gap-2 rounded-lg bg-white/95 px-3 py-2 text-[11px] shadow-sm pointer-events-none">
      <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-full bg-[#DD4343]" /> Berat</span>
      <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-full bg-[#F47C20]" /> Sedang</span>
      <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-full bg-[#2EAF5D]" /> Ringan</span>
    </div>
  </div>
);

export default function Map() {
  const [reports, setReports] = useState([]);
  const [activePoint, setActivePoint] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const loadReports = async () => {
      try {
        const data = await api("/map");
        if (!cancelled) {
          setReports(Array.isArray(data.reports) ? data.reports : []);
          setError("");
        }
      } catch (err) {
        if (!cancelled) setError(err.message || "Gagal memuat laporan");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    const refreshOnFocus = () => {
      if (!document.hidden) loadReports();
    };
    loadReports();
    window.addEventListener("focus", refreshOnFocus);
    document.addEventListener("visibilitychange", refreshOnFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refreshOnFocus);
      document.removeEventListener("visibilitychange", refreshOnFocus);
    };
  }, []);

  // Hanya tampilkan laporan yang punya koordinat valid dan berada di area Batam.
  const batamReports = useMemo(() => reports.filter((report) => {
    if (report.latitude === null || report.latitude === undefined ||
        report.longitude === null || report.longitude === undefined ||
        report.latitude === "" || report.longitude === "") return false;
    const latitude = Number(report.latitude);
    const longitude = Number(report.longitude);
    return Number.isFinite(latitude) && Number.isFinite(longitude) &&
      BATAM_BOUNDS.contains([latitude, longitude]);
  }).map((report) => ({
    ...report,
    latitude: Number(report.latitude),
    longitude: Number(report.longitude),
  })), [reports]);

  // Laporan selesai tetap tercatat dalam statistik, tetapi tidak tampil di peta.
  const activeReports = batamReports.filter((report) => report.status !== "Selesai");

  const locations = activeReports.map((r) => ({
    id: r.id,
    title: r.street || "Lokasi tanpa nama",
    desc: `${r.damage || "Kerusakan jalan"} • ${r.severity || "-"}`,
    color: r.severity === "Berat" ? "bg-red" : r.severity === "Sedang" ? "bg-orange" : "bg-green",
    latitude: r.latitude,
    longitude: r.longitude,
  }));
  return (
    <div className="h-dvh md:h-screen w-full bg-grey-light flex flex-col font-inter overflow-hidden">
      <Navbar />

      <main className="mobile-route-scroll flex-1 w-full pt-2 md:pt-20 flex flex-col md:flex-row overflow-y-auto md:overflow-hidden">
        <aside className="w-full md:w-80 lg:w-100 h-auto md:h-full bg-grey-light border-r border-grey overflow-visible md:overflow-y-auto shrink-0 hide-scrollbar z-10 flex flex-col pb-10 md:pb-0">
          {/* STATISTIK */}
          <div className="p-4 md:p-6 flex flex-col gap-4 md:gap-6 shrink-0">
            <h1 className="text-[20px] md:text-[22px] font-bold text-black text-center md:text-left">
              Statistik Kerusakan
            </h1>

            <div className="flex flex-col gap-3">
              <div className="flex justify-between items-center p-4 rounded-xl border border-grey bg-white shadow-sm">
                <div className="flex flex-col">
                  <span className="text-xs text-grey-2 mb-1 font-medium">
                    Total Laporan
                  </span>
                  <span className="text-[28px] font-bold text-black leading-none">
                    {batamReports.length}
                  </span>
                </div>
                <div className="w-10 h-10 rounded-xl bg-grey-light text-grey-2 border border-grey/50 flex items-center justify-center">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M12 20h9"></path>
                    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
                  </svg>
                </div>
              </div>

              <div className="flex justify-between items-center p-4 rounded-xl bg-soft-red border border-red/30 shadow-sm">
                <div className="flex flex-col">
                  <span className="text-xs text-red mb-1 font-medium">
                    Kerusakan Berat
                  </span>
                  <span className="text-[28px] font-bold text-red leading-none">
                    {batamReports.filter(r=>r.severity==='Berat').length}
                  </span>
                </div>
                <div className="w-10 h-10 rounded-xl bg-white/60 text-red flex items-center justify-center">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                    <line x1="12" y1="9" x2="12" y2="13"></line>
                    <line x1="12" y1="17" x2="12.01" y2="17"></line>
                  </svg>
                </div>
              </div>

              <div className="flex justify-between items-center p-4 rounded-xl bg-soft-orange border border-orange/30 shadow-sm">
                <div className="flex flex-col">
                  <span className="text-xs text-orange mb-1 font-medium">
                    Sedang diperbaiki
                  </span>
                  <span className="text-[28px] font-bold text-orange leading-none">
                    {batamReports.filter(r=>r.status==='Proses Perbaikan').length}
                  </span>
                </div>
                <div className="w-10 h-10 rounded-xl bg-white/60 text-orange flex items-center justify-center">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="12" cy="12" r="10"></circle>
                    <polyline points="12 6 12 12 16 14"></polyline>
                  </svg>
                </div>
              </div>

              <div className="flex justify-between items-center p-4 rounded-xl bg-soft-green border border-green/30 shadow-sm">
                <div className="flex flex-col">
                  <span className="text-xs text-green mb-1 font-medium">
                    Selesai diperbaiki
                  </span>
                  <span className="text-[28px] font-bold text-green leading-none">
                    {batamReports.filter(r => r.status === "Selesai").length}
                  </span>
                </div>
                <div className="w-10 h-10 rounded-xl bg-white/60 text-green flex items-center justify-center">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                    <polyline points="22 4 12 14.01 9 11.01"></polyline>
                  </svg>
                </div>
              </div>
            </div>
          </div>

          {/* AREA PETA KHUSUS MOBILE */}
          <MapView coords={activePoint} reports={activeReports} className="w-full h-80 md:hidden block shrink-0 border-y border-grey" />

          {/* DAFTAR LOKASI */}
          <div className="p-4 md:p-6 pt-5 md:pt-0 pb-0 md:pb-0 shrink-0">
            <h2 className="text-[12px] font-bold text-grey-2 uppercase tracking-wider mb-4 text-center md:text-left">
              LOKASI KERUSAKAN
            </h2>
            <div className="flex flex-col gap-3 pb-0 md:pb-8">
              {loading && <p className="text-sm text-grey-2">Memuat laporan...</p>}
              {error && <p className="text-sm text-red" role="alert">{error}</p>}
              {!loading && !error && locations.length === 0 && (
                <p className="text-sm text-grey-2">Tidak ada kerusakan aktif dengan koordinat di Batam.</p>
              )}
              {locations.map((loc) => (
                <button type="button" onClick={()=>setActivePoint(loc)}
                  key={loc.id}
                  className="flex items-center gap-4 p-4 rounded-xl border border-grey bg-white shadow-sm hover:border-green/50 transition-colors cursor-pointer"
                >
                  <div
                    className={`w-3.5 h-3.5 rounded-full ${loc.color} shrink-0`}
                  ></div>
                  <div className="flex flex-col">
                    <span className="text-[15px] font-bold text-black leading-tight mb-0.5">
                      {loc.title}
                    </span>
                    <span className="text-[13px] text-grey-2">{loc.desc}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* AREA PETA KHUSUS DESKTOP */}
        <MapView coords={activePoint} reports={activeReports} className="flex-1 h-full bg-grey-light hidden md:block" />
      </main>
    </div>
  );
}
