import { useEffect, useRef } from "react";
import L from "leaflet";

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

function pinIcon(color: string, emoji: string) {
  return L.divIcon({
    className: "custom-map-pin",
    html: `<div style="display:flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:9999px;background:${color};color:#fff;font-size:13px;font-weight:700;border:2px solid #fff;box-shadow:0 2px 8px rgba(35,29,25,0.28);">${emoji}</div>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
}

const RESTAURANT_ICON = pinIcon("#D95F0E", "R");
const DROP_ICON = pinIcon("#15803D", "H");
const RIDER_ICON = pinIcon("#2563EB", "M");

export function LiveMap({
  restaurant,
  destination,
  rider,
  fitKey,
  onSelectLocation,
  className = "h-72 w-full",
}: LiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<{
    restaurant?: L.Marker;
    destination?: L.Marker;
    rider?: L.Marker;
    route?: L.Polyline;
  }>({});
  const lastFitKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const center: [number, number] = destination
      ? [destination.lat, destination.lng]
      : restaurant
        ? [restaurant.lat, restaurant.lng]
        : [13.6288, 79.4192];

    const map = L.map(containerRef.current, {
      center,
      zoom: 14,
      zoomControl: true,
    });

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      markersRef.current = {};
      lastFitKeyRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !onSelectLocation) return;

    const handleClick = (event: L.LeafletMouseEvent) => {
      onSelectLocation(
        Number(event.latlng.lat.toFixed(6)),
        Number(event.latlng.lng.toFixed(6)),
      );
    };
    map.on("click", handleClick);
    return () => {
      map.off("click", handleClick);
    };
  }, [onSelectLocation]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const refs = markersRef.current;
    const boundsPoints: L.LatLngExpression[] = [];

    if (restaurant) {
      if (!refs.restaurant) {
        refs.restaurant = L.marker([restaurant.lat, restaurant.lng], { icon: RESTAURANT_ICON })
          .addTo(map)
          .bindTooltip(restaurant.label || "Restaurant");
      } else {
        refs.restaurant.setLatLng([restaurant.lat, restaurant.lng]);
        if (restaurant.label) refs.restaurant.setTooltipContent(restaurant.label);
      }
      boundsPoints.push([restaurant.lat, restaurant.lng]);
    } else if (refs.restaurant) {
      refs.restaurant.remove();
      refs.restaurant = undefined;
    }

    if (destination) {
      if (!refs.destination) {
        refs.destination = L.marker([destination.lat, destination.lng], { icon: DROP_ICON })
          .addTo(map)
          .bindTooltip(destination.label || "Delivery pin");
      } else {
        refs.destination.setLatLng([destination.lat, destination.lng]);
        if (destination.label) refs.destination.setTooltipContent(destination.label);
      }
      boundsPoints.push([destination.lat, destination.lng]);
    } else if (refs.destination) {
      refs.destination.remove();
      refs.destination = undefined;
    }

    if (rider) {
      if (!refs.rider) {
        refs.rider = L.marker([rider.lat, rider.lng], { icon: RIDER_ICON })
          .addTo(map)
          .bindTooltip(rider.label || "Rider");
      } else {
        refs.rider.setLatLng([rider.lat, rider.lng]);
      }
      boundsPoints.push([rider.lat, rider.lng]);
    } else if (refs.rider) {
      refs.rider.remove();
      refs.rider = undefined;
    }

    const linePoints: L.LatLngExpression[] = [];
    if (restaurant) linePoints.push([restaurant.lat, restaurant.lng]);
    if (rider) linePoints.push([rider.lat, rider.lng]);
    if (destination) linePoints.push([destination.lat, destination.lng]);

    if (linePoints.length >= 2) {
      if (!refs.route) {
        refs.route = L.polyline(linePoints, {
          color: "#D95F0E",
          weight: 3,
          dashArray: "6 6",
        }).addTo(map);
      } else {
        refs.route.setLatLngs(linePoints);
      }
    } else if (refs.route) {
      refs.route.remove();
      refs.route = undefined;
    }

    const computedKey =
      fitKey ??
      `${restaurant ? `${restaurant.lat},${restaurant.lng}` : ""}|${
        destination ? `${destination.lat},${destination.lng}` : ""
      }`;

    if (boundsPoints.length > 0 && lastFitKeyRef.current !== computedKey) {
      if (boundsPoints.length >= 2) {
        map.fitBounds(L.latLngBounds(boundsPoints), { padding: [40, 40], maxZoom: 15 });
      } else {
        map.setView(boundsPoints[0], 14);
      }
      lastFitKeyRef.current = computedKey;
    }
  }, [restaurant, destination, rider, fitKey]);

  return (
    <div className={`overflow-hidden rounded-2xl border border-subtle ${className}`}>
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
