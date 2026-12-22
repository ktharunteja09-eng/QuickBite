import { useEffect, useRef } from "react";
import L from "leaflet";
import {
  MapContainer,
  Marker,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from "react-leaflet";
import { DEFAULT_CITY } from "../config";

interface Point {
  lat: number;
  lng: number;
  label?: string;
}

interface LiveMapProps {
  restaurant?: Point | null;
  destination?: Point | null;
  rider?: Point | null;
  /** Change this key (e.g. selected order ID) to re-fit viewport bounds cleanly. */
  fitKey?: string | null;
  onSelectLocation?: (lat: number, lng: number) => void;
  className?: string;
}

function pinIcon(variantClass: string, label: string) {
  return L.divIcon({
    className: "custom-map-pin",
    html: `<div class="map-pin ${variantClass}">${label}</div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  });
}

const RESTAURANT_ICON = pinIcon("map-pin-restaurant", "R");
const DROP_ICON = pinIcon("map-pin-drop", "H");
const RIDER_ICON = pinIcon("map-pin-rider", "M");

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function MapClickPicker({
  onSelectLocation,
}: {
  onSelectLocation?: (lat: number, lng: number) => void;
}) {
  useMapEvents({
    click(event) {
      if (!onSelectLocation) return;
      onSelectLocation(
        Number(event.latlng.lat.toFixed(6)),
        Number(event.latlng.lng.toFixed(6)),
      );
    },
  });
  return null;
}

function BoundsController({
  restaurant,
  destination,
  rider,
  fitKey,
}: {
  restaurant?: Point | null;
  destination?: Point | null;
  rider?: Point | null;
  fitKey?: string | null;
}) {
  const map = useMap();
  const lastFitKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const pts: L.LatLngExpression[] = [];
    if (restaurant) pts.push([restaurant.lat, restaurant.lng]);
    if (destination) pts.push([destination.lat, destination.lng]);
    if (rider) pts.push([rider.lat, rider.lng]);
    if (pts.length === 0) return;

    const key =
      fitKey ??
      `${restaurant ? `${restaurant.lat},${restaurant.lng}` : ""}|${
        destination ? `${destination.lat},${destination.lng}` : ""
      }`;

    if (lastFitKeyRef.current !== key) {
      if (pts.length >= 2) {
        map.fitBounds(L.latLngBounds(pts), { padding: [44, 44], maxZoom: 15 });
      } else {
        map.setView(pts[0], 14);
      }
      lastFitKeyRef.current = key;
    }
  }, [map, restaurant, destination, rider, fitKey]);

  return null;
}

function SmoothRiderMarker({ rider }: { rider: Point }) {
  const markerRef = useRef<L.Marker | null>(null);
  const posRef = useRef<{ lat: number; lng: number }>({ lat: rider.lat, lng: rider.lng });
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (prefersReducedMotion()) {
      marker.setLatLng([rider.lat, rider.lng]);
      posRef.current = { lat: rider.lat, lng: rider.lng };
      return;
    }

    const start = { ...posRef.current };
    const end = { lat: rider.lat, lng: rider.lng };
    const duration = 900;
    const startTime = performance.now();

    const animate = (now: number) => {
      const t = Math.min((now - startTime) / duration, 1);
      const eased = 1 - (1 - t) ** 3;
      const lat = start.lat + (end.lat - start.lat) * eased;
      const lng = start.lng + (end.lng - start.lng) * eased;
      marker.setLatLng([lat, lng]);
      posRef.current = { lat, lng };
      if (t < 1) {
        rafRef.current = window.requestAnimationFrame(animate);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = window.requestAnimationFrame(animate);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [rider.lat, rider.lng]);

  return (
    <Marker
      ref={markerRef}
      position={[posRef.current.lat, posRef.current.lng]}
      icon={RIDER_ICON}
    >
      <Tooltip>{rider.label || "Rider"}</Tooltip>
    </Marker>
  );
}

export function LiveMap({
  restaurant,
  destination,
  rider,
  fitKey,
  onSelectLocation,
  className = "h-72 w-full",
}: LiveMapProps) {
  const initialCenter: [number, number] = destination
    ? [destination.lat, destination.lng]
    : restaurant
      ? [restaurant.lat, restaurant.lng]
      : [DEFAULT_CITY.lat, DEFAULT_CITY.lng];

  return (
    <div className={`map-tiles-muted overflow-hidden rounded-lg border border-subtle ${className}`}>
      <MapContainer center={initialCenter} zoom={14} className="h-full w-full" scrollWheelZoom>
        <TileLayer
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution="&copy; OpenStreetMap contributors"
          maxZoom={19}
        />

        <MapClickPicker onSelectLocation={onSelectLocation} />
        <BoundsController
          restaurant={restaurant}
          destination={destination}
          rider={rider}
          fitKey={fitKey}
        />

        {restaurant && (
          <Marker position={[restaurant.lat, restaurant.lng]} icon={RESTAURANT_ICON}>
            <Tooltip>{restaurant.label || "Pickup"}</Tooltip>
          </Marker>
        )}

        {destination && (
          <Marker position={[destination.lat, destination.lng]} icon={DROP_ICON}>
            <Tooltip>{destination.label || "Drop-off"}</Tooltip>
          </Marker>
        )}

        {rider && <SmoothRiderMarker rider={rider} />}

        {restaurant && destination && (
          <Polyline
            positions={[
              [restaurant.lat, restaurant.lng],
              [destination.lat, destination.lng],
            ]}
            pathOptions={{ className: "map-route-line" }}
          />
        )}
      </MapContainer>
    </div>
  );
}
