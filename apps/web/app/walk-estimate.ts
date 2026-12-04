/**
 * A rough walking time between two stops, from straight-line distance with a detour allowance.
 * Shown only where no routed estimate exists, and always labelled as an estimate.
 */
const DETOUR = 1.3;
const METERS_PER_MINUTE = 75;

type Point = { latitude: number | null; longitude: number | null };

export function walkEstimate(from: Point, to: Point): { meters: number; minutes: number } | null {
  if (from.latitude === null || from.longitude === null || to.latitude === null || to.longitude === null) return null;
  const radians = (value: number) => value * Math.PI / 180;
  const dLat = radians(to.latitude - from.latitude);
  const dLng = radians(to.longitude - from.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) * Math.sin(dLng / 2) ** 2;
  const meters = 2 * 6371000 * Math.asin(Math.sqrt(h)) * DETOUR;
  return { meters, minutes: Math.max(1, Math.ceil(meters / METERS_PER_MINUTE)) };
}

export function distanceLabel(meters: number) {
  return meters < 1000 ? `${Math.max(10, Math.round(meters / 10) * 10)} m` : `${(meters / 1000).toFixed(meters < 10000 ? 1 : 0)} km`;
}

export function durationLabel(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} ${hours === 1 ? "hour" : "hours"}`;
}
