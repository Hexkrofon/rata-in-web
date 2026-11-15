// File: src/features/report/LocationStep.jsx
// Memerlukan: npm install leaflet react-leaflet
import { useEffect, useRef, useState } from "react";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// Batas kotak kerja sekitar Pulau Batam; bukan batas administrasi resmi.
const BATAM_BOUNDS = L.latLngBounds([0.92, 103.72], [1.25, 104.32]);
const BATAM_CENTER = { lat: 1.125, lng: 104.055 };
const isInBatamBounds = (lat, lng) =>
  Number.isFinite(lat) && Number.isFinite(lng) &&
  BATAM_BOUNDS.contains([lat, lng]);

const selectedMarkerIcon = L.divIcon({
  className: "",
  html: `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="48" viewBox="0 0 32 42"><path d="M16 0C7.16 0 0 7.16 0 16c0 11 16 26 16 26s16-15 16-26C32 7.16 24.84 0 16 0Z" fill="#DD4343" stroke="white" stroke-width="1.5"/><circle cx="16" cy="15" r="5.3" fill="white"/></svg>`,
  iconSize: [36, 48],
  iconAnchor: [18, 46],
});

function MapController({ coords, onPick }) {
  const map = useMap();
  useEffect(() => {
    if (coords && isInBatamBounds(coords.lat, coords.lng)) {
      map.flyTo([coords.lat, coords.lng], Math.max(map.getZoom(), 15), { duration: 0.6 });
    }
  }, [coords, map]);
  useMapEvents({
    click(event) {
      if (isInBatamBounds(event.latlng.lat, event.latlng.lng)) {
        onPick(event.latlng.lat, event.latlng.lng);
      }
    },
  });
  return null;
}

async function reverseAddress(lat, lng, signal) {
  const url = `https://nominatim.openstreetmap.org/reverse?format=json&accept-language=id&lat=${lat}&lon=${lng}`;
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("Gagal mendapatkan nama jalan");
  const data = await response.json();
  return data.display_name || `Koordinat: ${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

export default function LocationStep({ onNext, onData }) {
  const [locationText, setLocationText] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isLocationFound, setIsLocationFound] = useState(false);
  const [coords, setCoords] = useState(BATAM_CENTER);
  const [isManualMode, setIsManualMode] = useState(false);
  const [mapType, setMapType] = useState("roadmap");
  const [error, setError] = useState("");
  const textAreaRef = useRef(null);
  const reverseRef = useRef(null);
  const requestIdRef = useRef(0);

  const pickLocation = async (lat, lng) => {
    if (!isInBatamBounds(lat, lng)) {
      setError("Pilih lokasi di wilayah Batam saja.");
      return;
    }
    reverseRef.current?.abort();
    const controller = new AbortController();
    reverseRef.current = controller;
    const requestId = ++requestIdRef.current;
    setCoords({ lat, lng });
    setIsManualMode(false);
    setIsLocationFound(false);
    setIsLoading(true);
    setLocationText("Mengambil nama jalan...");
    setError("");
    try {
      const address = await reverseAddress(lat, lng, controller.signal);
      if (requestId !== requestIdRef.current) return;
      setLocationText(address);
    } catch (err) {
      if (err.name === "AbortError" || requestId !== requestIdRef.current) return;
      setLocationText(`Koordinat: ${lat.toFixed(6)}, ${lng.toFixed(6)}, Batam`);
    } finally {
      if (requestId === requestIdRef.current) {
        setIsLocationFound(true);
        setIsLoading(false);
      }
    }
  };

  const autoDetectLocation = () => {
    reverseRef.current?.abort();
    ++requestIdRef.current;
    setIsManualMode(false);
    setIsLoading(true);
    setIsLocationFound(false);
    setLocationText("Mencari lokasi GPS...");
    setError("");
    if (!navigator.geolocation) {
      setIsLoading(false);
      setLocationText("");
      setError("Browser tidak mendukung GPS. Klik lokasi pada peta Batam atau gunakan Input Manual.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        if (!isInBatamBounds(latitude, longitude)) {
          setCoords(BATAM_CENTER);
          setLocationText("");
          setIsLocationFound(false);
          setIsLoading(false);
          setError("Lokasi GPS Anda berada di luar area Batam. Pilih titik kerusakan di peta Batam atau gunakan Input Manual.");
          return;
        }
        void pickLocation(latitude, longitude);
      },
      () => {
        setIsLoading(false);
        setLocationText("");
        setError("GPS tidak tersedia atau izin lokasi ditolak. Klik titik di peta Batam atau pilih Input Manual.");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };

  // Tidak auto-mendeteksi GPS untuk menghindari otomatis memilih lokasi di luar Batam.
  useEffect(() => () => reverseRef.current?.abort(), []);

  const enableManualMode = () => {
    reverseRef.current?.abort();
    ++requestIdRef.current;
    setIsManualMode(true);
    setIsLocationFound(false);
    setIsLoading(false);
    setLocationText("");
    setError("");
    setTimeout(() => textAreaRef.current?.focus(), 50);
  };

  useEffect(() => {
    if (!isManualMode || locationText.trim().length < 5) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsLoading(true);
      try {
        // Hasil geocoding dibatasi di bbox Batam, bukan seluruh Indonesia.
        const viewbox = "103.72,1.25,104.32,0.92";
        const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&bounded=1&viewbox=${viewbox}&q=${encodeURIComponent(locationText.trim())}`;
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error("Pencarian alamat gagal");
        const results = await response.json();
        const match = results.find((r) => isInBatamBounds(Number(r.lat), Number(r.lon)));
        if (!match) {
          setIsLocationFound(false);
          setError("Alamat tidak ditemukan di area Batam. Coba nama jalan lain atau klik pada peta.");
          return;
        }
        setCoords({ lat: Number(match.lat), lng: Number(match.lon) });
        setIsLocationFound(true);
        setError("");
      } catch (err) {
        if (err.name !== "AbortError") {
          setIsLocationFound(false);
          setError("Gagal mencari alamat. Pilih lokasi dengan klik pada peta.");
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }, 850);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [locationText, isManualMode]);

  const canContinue = isLocationFound && !isLoading && locationText.trim().length > 0 && isInBatamBounds(coords.lat, coords.lng);
  const handleContinue = () => {
    if (!canContinue) {
      setError("Pilih lokasi kerusakan yang valid di area Batam terlebih dahulu.");
      return;
    }
    onData({ street: locationText.trim().slice(0, 200), region: "Batam", latitude: coords.lat, longitude: coords.lng });
    onNext();
  };

  return (
    <div className="bg-white rounded-3xl shadow-sm border border-grey-1 p-5 md:p-8 flex flex-col w-full">
      <div className="text-left mb-3 md:mb-6">
        <h2 className="text-[15px] md:text-[20px] font-bold text-black mb-0.5 md:mb-1.5">Konfirmasi Lokasi</h2>
        <p className="text-[11px] md:text-[14px] text-grey-2">Pastikan lokasi kerusakan jalan berada di area Batam. Klik peta untuk menentukan titik.</p>
      </div>

      <div className="w-full h-44 md:h-80 bg-grey-light relative overflow-hidden rounded-2xl border border-grey-1 mb-2.5 md:mb-4">
        <MapContainer
          center={[BATAM_CENTER.lat, BATAM_CENTER.lng]}
          zoom={13}
          minZoom={10}
          maxZoom={19}
          maxBounds={BATAM_BOUNDS}
          maxBoundsViscosity={1}
          scrollWheelZoom={true}
          className="w-full h-full"
          style={{ zIndex: 0 }}
        >
          {mapType === "roadmap" ? (
            <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
          ) : (
            <TileLayer attribution='Tiles &copy; Esri, Maxar, Earthstar Geographics' url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" />
          )}
          <MapController coords={isLocationFound ? coords : null} onPick={pickLocation} />
          {isLocationFound && <Marker position={[coords.lat, coords.lng]} icon={selectedMarkerIcon} />}
        </MapContainer>
        <div className="absolute top-2 right-2 z-[500] flex bg-white/95 rounded-lg p-1 shadow-md border border-grey-1">
          <button type="button" onClick={() => setMapType("roadmap")} className={`px-2 py-1 text-[10px] font-bold rounded-md ${mapType === "roadmap" ? "bg-green text-white" : "text-grey-2 hover:text-black"}`}>Peta</button>
          <button type="button" onClick={() => setMapType("satellite")} className={`px-2 py-1 text-[10px] font-bold rounded-md ${mapType === "satellite" ? "bg-green text-white" : "text-grey-2 hover:text-black"}`}>Satelit</button>
        </div>
        {isLoading && <div className="absolute inset-0 z-[400] pointer-events-none flex items-center justify-center bg-white/30"><div className="w-7 h-7 border-[3px] border-green border-t-transparent rounded-full animate-spin" /></div>}
      </div>

      <div className="relative mb-2 md:mb-4">
        <div className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3 h-3 rounded-full z-10" style={{ backgroundColor: isLocationFound ? "#2EAF5D" : "#F97316" }} />
        <textarea
          ref={textAreaRef}
          value={locationText}
          onChange={(e) => { setLocationText(e.target.value); setIsLocationFound(false); setError(""); }}
          readOnly={!isManualMode}
          rows={1}
          placeholder={isManualMode ? "Ketik nama jalan di Batam..." : "Klik titik di peta atau gunakan lokasi saya..."}
          className={`w-full pl-9 pr-3 py-2.5 md:py-3 rounded-xl text-[10px] md:text-[13px] font-medium text-black focus:outline-none resize-none leading-snug overflow-hidden whitespace-nowrap ${isManualMode ? "border border-[#F97316] bg-white ring-2 ring-[#F97316]/20" : "border border-grey-1 bg-grey-light"}`}
          style={{ whiteSpace: "nowrap", overflowX: "auto" }}
        />
      </div>

      {error && <p role="alert" className="text-red text-xs md:text-sm mb-3">{error}</p>}
      <div className="flex gap-2 md:gap-3 mb-3 md:mb-6">
        <button type="button" onClick={autoDetectLocation} className={`flex-1 py-2.5 md:py-3 border rounded-xl flex items-center justify-center gap-1.5 text-[10px] md:text-[13px] font-bold shadow-sm ${!isManualMode ? "border-green text-green" : "border-grey-1 text-black hover:bg-grey-light"}`}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>
          Gunakan lokasi saya
        </button>
        <button type="button" onClick={enableManualMode} className={`flex-1 py-2.5 md:py-3 border rounded-xl flex items-center justify-center gap-1.5 text-[10px] md:text-[13px] font-bold shadow-sm ${isManualMode ? "border-black text-black" : "border-grey-1 text-black hover:bg-grey-light"}`}>Input Manual</button>
      </div>
      <button type="button" onClick={handleContinue} disabled={!canContinue} className={`w-full py-2.5 md:py-3.5 rounded-xl font-bold text-[12px] md:text-[14px] shadow-sm ${canContinue ? "bg-green text-white hover:opacity-90" : "bg-grey-light text-grey-1 cursor-not-allowed border border-grey-1"}`}>Lanjut ke Analisis AI</button>
    </div>
  );
}
