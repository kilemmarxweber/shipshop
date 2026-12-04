"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MapContainer, Marker, Polyline, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";
import { LocateFixed } from "lucide-react";
import { bearingDeg } from "@/lib/browser-geolocation";
import type { LatLng } from "@/lib/delivery-tracking-client";
import "leaflet/dist/leaflet.css";

/** Fond clair façon « navigation » (Carto Voyager), comme l'app mobile. */
const TILE_URL = "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png";
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';
const KINSHASA: LatLng = { lat: -4.325, lng: 15.322 };
const GREEN = "#00C853";
const GREEN_DEEP = "#00855A";

function pinIcon(color: string, glyph: string) {
  return L.divIcon({
    className: "",
    iconSize: [34, 42],
    iconAnchor: [17, 40],
    html: `<div style="position:relative;width:34px;height:42px">
      <div style="position:absolute;left:0;top:0;width:34px;height:34px;border-radius:50% 50% 50% 0;
        transform:rotate(-45deg);background:${color};border:3px solid #fff;
        box-shadow:0 3px 8px rgba(0,0,0,.3)"></div>
      <div style="position:absolute;left:0;top:0;width:34px;height:34px;display:grid;place-items:center;
        font-size:15px;line-height:1">${glyph}</div>
    </div>`,
  });
}

const destIcon = pinIcon("#111827", "🏠");
const shopIcon = pinIcon(GREEN_DEEP, "🏪");

/** L'emoji 🛵 regarde vers la gauche : on le retourne quand le cap va vers l'est. */
function facesEast(heading: number) {
  const h = ((heading % 360) + 360) % 360;
  return h > 0 && h < 180;
}

function riderIcon(heading: number, live: boolean, stale: boolean) {
  const ring = stale ? "rgba(245,158,11,.35)" : "rgba(0,200,83,.28)";
  return L.divIcon({
    className: "",
    iconSize: [56, 56],
    iconAnchor: [28, 28],
    html: `<div style="position:relative;width:56px;height:56px;display:grid;place-items:center">
      ${live && !stale ? `<span class="ss-rider-pulse" style="position:absolute;inset:0;border-radius:9999px;background:${ring}"></span>` : `<span style="position:absolute;inset:6px;border-radius:9999px;background:${ring}"></span>`}
      <div style="position:relative;width:40px;height:40px;border-radius:9999px;background:${stale ? "#F59E0B" : GREEN_DEEP};
        border:3px solid #fff;box-shadow:0 4px 10px rgba(0,0,0,.3);display:grid;place-items:center;
        font-size:20px;line-height:1">
        <span style="display:inline-block;transform:scaleX(${facesEast(heading) ? -1 : 1});transition:transform .3s ease">🛵</span>
      </div>
    </div>`,
  });
}

function FitOnce({ points, follow }: { points: LatLng[]; follow: boolean }) {
  const map = useMap();
  const key = points.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join("|");
  useEffect(() => {
    if (!follow || points.length === 0) return;
    if (points.length === 1) {
      map.setView([points[0].lat, points[0].lng], Math.max(map.getZoom(), 15), { animate: true });
      return;
    }
    const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number]));
    map.fitBounds(bounds, { paddingTopLeft: [24, 110], paddingBottomRight: [24, 24], maxZoom: 17 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, follow, map]);
  return null;
}

function StopFollowOnDrag({ onDrag }: { onDrag: () => void }) {
  const map = useMap();
  useEffect(() => {
    map.on("dragstart", onDrag);
    return () => {
      map.off("dragstart", onDrag);
    };
  }, [map, onDrag]);
  return null;
}

export type TrackingMapProps = {
  courier: (LatLng & { heading?: number | null }) | null;
  destination: LatLng | null;
  shop?: LatLng | null;
  route?: LatLng[] | null;
  live: boolean;
  stale?: boolean;
};

/**
 * Carte de suivi : livreur à moto (interpolé entre positions réelles),
 * boutique, destination et itinéraire calculé par le serveur.
 */
export default function TrackingMap({
  courier,
  destination,
  shop,
  route,
  live,
  stale = false,
}: TrackingMapProps) {
  const [animated, setDisplay] = useState<LatLng | null>(courier);
  // Plus de position (fin de course) : on retire la moto.
  const display = courier ? animated : null;
  const [heading, setHeading] = useState(courier?.heading ?? 90);
  const [follow, setFollow] = useState(true);
  const displayRef = useRef<LatLng | null>(courier);

  // Glissement doux entre deux positions GPS.
  useEffect(() => {
    if (!courier) {
      displayRef.current = null;
      return;
    }
    const from = displayRef.current ?? courier;
    const to = { lat: courier.lat, lng: courier.lng };
    const moved = Math.abs(from.lat - to.lat) > 0.00001 || Math.abs(from.lng - to.lng) > 0.00001;
    const nextHeading =
      courier.heading ?? (moved ? bearingDeg(from.lat, from.lng, to.lat, to.lng) : null);
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    // Sans déplacement (ou animations réduites) : saut direct.
    const duration = !moved || reduce ? 0 : 1200;
    let start = 0;
    let raf = 0;
    const tick = (now: number) => {
      if (!start) {
        start = now;
        if (nextHeading != null) setHeading(nextHeading);
      }
      const t = duration ? Math.min(1, (now - start) / duration) : 1;
      const ease = 1 - (1 - t) ** 3;
      const next = {
        lat: from.lat + (to.lat - from.lat) * ease,
        lng: from.lng + (to.lng - from.lng) * ease,
      };
      displayRef.current = next;
      setDisplay(next);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [courier?.lat, courier?.lng, courier?.heading]); // eslint-disable-line react-hooks/exhaustive-deps

  const fitPoints = useMemo(() => {
    const pts: LatLng[] = [];
    if (courier) pts.push({ lat: courier.lat, lng: courier.lng });
    if (destination) pts.push(destination);
    if (!courier && shop) pts.push(shop);
    return pts;
  }, [courier?.lat, courier?.lng, destination?.lat, destination?.lng, shop?.lat, shop?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const center = display ?? destination ?? shop ?? KINSHASA;
  const icon = useMemo(() => riderIcon(heading, live, stale), [heading, live, stale]);

  const path: [number, number][] | null =
    route && route.length > 1
      ? route.map((p) => [p.lat, p.lng])
      : display && destination
        ? [
            [display.lat, display.lng],
            [destination.lat, destination.lng],
          ]
        : null;
  const serverRoute = Boolean(route && route.length > 1);

  return (
    <div className="relative h-full w-full">
      <style>{`
        @keyframes ss-rider-pulse { 0% { transform: scale(.55); opacity: .9 } 100% { transform: scale(1.25); opacity: 0 } }
        .ss-rider-pulse { animation: ss-rider-pulse 1.8s ease-out infinite }
        @media (prefers-reduced-motion: reduce) { .ss-rider-pulse { animation: none } }
      `}</style>
      <MapContainer
        center={[center.lat, center.lng]}
        zoom={14}
        scrollWheelZoom
        zoomControl={false}
        className="z-0 h-full w-full"
      >
        <TileLayer attribution={TILE_ATTRIBUTION} url={TILE_URL} subdomains="abcd" detectRetina />
        {path && (
          <>
            {serverRoute && (
              <Polyline positions={path} pathOptions={{ color: "#ffffff", weight: 9, opacity: 0.9 }} />
            )}
            <Polyline
              positions={path}
              pathOptions={
                serverRoute
                  ? { color: GREEN, weight: 5, opacity: 1 }
                  : { color: GREEN_DEEP, weight: 3, dashArray: "8 10", opacity: 0.8 }
              }
            />
          </>
        )}
        {shop && <Marker position={[shop.lat, shop.lng]} icon={shopIcon} />}
        {destination && <Marker position={[destination.lat, destination.lng]} icon={destIcon} />}
        {display && <Marker position={[display.lat, display.lng]} icon={icon} zIndexOffset={1000} />}
        <FitOnce points={fitPoints} follow={follow} />
        <StopFollowOnDrag onDrag={() => setFollow(false)} />
      </MapContainer>
      {!follow && fitPoints.length > 0 && (
        <button
          type="button"
          onClick={() => setFollow(true)}
          className="absolute right-3 top-3 z-[500] grid size-11 cursor-pointer place-items-center rounded-full bg-white text-[#00855A] shadow-lg transition active:scale-95"
          aria-label="Recentrer la carte"
        >
          <LocateFixed className="size-5" />
        </button>
      )}
    </div>
  );
}
