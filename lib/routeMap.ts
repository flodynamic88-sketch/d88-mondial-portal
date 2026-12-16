/**
 * Printable route-map support (no Google Maps API key required): resolves
 * stop addresses to coordinates, asks a public routing service for the
 * actual road path between them (in the exact planned order -- never
 * reordered), and renders a static map image that can be embedded directly
 * in a printed page -- unlike the interactive Google Maps link/QR in
 * lib/googleMapsRoute.ts, which only works on a screen that can open a
 * browser.
 */

export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface RouteMapResult {
  imageUrl: string | null;
  distanceKm: number | null;
  durationMin: number | null;
  /** How many of the input addresses could not be placed on the map --
   *  surfaced so the page can show a small "N stop(s) not mapped" note
   *  instead of silently dropping them. */
  unresolvedCount: number;
}

// Module-level cache so the same store address (which repeats across many
// trucks/route plans) is only geocoded once per browser session, instead
// of once per print page that happens to include it.
const geocodeCache = new Map<string, GeoPoint | null>();

/** Geocodes one free-text address via OpenStreetMap's public Nominatim
 *  service. Returns null (never throws) if it can't be resolved, so one
 *  bad address doesn't blank out the whole route map. */
async function geocodeAddress(address: string): Promise<GeoPoint | null> {
  const key = address.trim().toLowerCase();
  if (!key) return null;
  if (geocodeCache.has(key)) return geocodeCache.get(key) ?? null;

  let result: GeoPoint | null = null;
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ph&q=${encodeURIComponent(
        address
      )}`,
      { headers: { Accept: "application/json" } }
    );
    if (res.ok) {
      const data = (await res.json()) as { lat: string; lon: string }[];
      const first = data[0];
      if (first) result = { lat: parseFloat(first.lat), lon: parseFloat(first.lon) };
    }
  } catch {
    result = null;
  }
  geocodeCache.set(key, result);
  return result;
}

/** Geocodes stop addresses IN ORDER, respecting Nominatim's ~1 request/sec
 *  usage policy (addresses already in the cache resolve instantly with no
 *  delay, which is the common case once a few route plans have printed).
 *  Returns one entry per input address, null where it couldn't be
 *  resolved. */
async function geocodeStops(addresses: string[]): Promise<(GeoPoint | null)[]> {
  const results: (GeoPoint | null)[] = [];
  for (const address of addresses) {
    const alreadyCached = geocodeCache.has(address.trim().toLowerCase());
    results.push(await geocodeAddress(address));
    if (!alreadyCached) await new Promise((resolve) => setTimeout(resolve, 1100));
  }
  return results;
}

/** Asks OSRM's public routing server for the actual road-following path
 *  between stops, in the EXACT order given. OSRM's /route endpoint never
 *  reorders stops -- only its separate /trip endpoint optimizes order,
 *  which is deliberately not used here, since the drop sequence is planned
 *  on purpose and must be preserved. Returns the polyline plus distance/
 *  duration, or null if routing failed. */
async function fetchRoute(
  points: GeoPoint[]
): Promise<{ path: GeoPoint[]; distanceKm: number; durationMin: number } | null> {
  if (points.length < 2) return null;
  try {
    const coords = points.map((p) => `${p.lon},${p.lat}`).join(";");
    const res = await fetch(
      `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`
    );
    if (!res.ok) return null;
    const data = await res.json();
    const route = data?.routes?.[0];
    const coordsArr = route?.geometry?.coordinates as [number, number][] | undefined;
    if (!coordsArr || !route) return null;
    return {
      path: coordsArr.map(([lon, lat]) => ({ lat, lon })),
      distanceKm: route.distance / 1000,
      durationMin: route.duration / 60,
    };
  } catch {
    return null;
  }
}

function downsample(points: GeoPoint[], max: number): GeoPoint[] {
  if (points.length <= max) return points;
  const step = points.length / max;
  const out: GeoPoint[] = [];
  for (let i = 0; i < max; i++) out.push(points[Math.floor(i * step)]);
  out.push(points[points.length - 1]);
  return out;
}

/** Google-Maps-style bounds -> zoom calculation (Web Mercator, 256px tiles)
 *  so the numbered markers and the route line all fit inside the rendered
 *  image with a little breathing room. */
function fitBounds(
  points: GeoPoint[],
  mapWidth: number,
  mapHeight: number
): { centerLat: number; centerLon: number; zoom: number } {
  const lats = points.map((p) => p.lat);
  const lons = points.map((p) => p.lon);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const centerLat = (minLat + maxLat) / 2;
  const centerLon = (minLon + maxLon) / 2;

  const latRad = (lat: number) => {
    const sin = Math.sin((lat * Math.PI) / 180);
    const radX2 = Math.log((1 + sin) / (1 - sin)) / 2;
    return Math.max(Math.min(radX2, Math.PI), -Math.PI) / 2;
  };
  const zoomFor = (mapPx: number, worldPx: number, fraction: number) =>
    fraction > 0 ? Math.floor(Math.log(mapPx / worldPx / fraction) / Math.LN2) : 16;

  const latFraction = (latRad(maxLat) - latRad(minLat)) / Math.PI;
  const lonDiff = maxLon - minLon;
  const lonFraction = (lonDiff < 0 ? lonDiff + 360 : lonDiff) / 360;

  const latZoom = zoomFor(mapHeight, 256, latFraction);
  const lonZoom = zoomFor(mapWidth, 256, lonFraction);
  // -1 for padding so markers near the edge of the bounds aren't flush
  // against the edge of the image.
  const zoom = Math.max(1, Math.min(latZoom, lonZoom, 16) - 1);

  return { centerLat, centerLon, zoom };
}

/** Builds a printable static map image URL (no API key) showing one
 *  numbered marker per drop plus the road route between them, via the
 *  public staticmap.openstreetmap.de renderer. This is a plain <img> src,
 *  so -- unlike the interactive Google Maps link -- it prints with the
 *  rest of the page. */
function buildStaticRouteMapUrl(
  stopPoints: GeoPoint[],
  path: GeoPoint[] | null,
  width = 640,
  height = 420
): string | null {
  const valid = stopPoints.filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon));
  if (valid.length === 0) return null;

  const boundsPoints = path && path.length > 0 ? [...valid, ...path] : valid;
  const { centerLat, centerLon, zoom } = fitBounds(boundsPoints, width, height);

  const markers = valid.map((p, i) => `${p.lat},${p.lon},red${Math.min(i + 1, 100)}`).join("|");

  const params = new URLSearchParams({
    center: `${centerLat},${centerLon}`,
    zoom: String(zoom),
    size: `${width}x${height}`,
    maptype: "mapnik",
    markers,
  });

  let url = `https://staticmap.openstreetmap.de/staticmap.php?${params.toString()}`;
  if (path && path.length > 1) {
    const simplified = downsample(path, 120);
    const pathParam = simplified.map((p) => `${p.lat},${p.lon}`).join("|");
    url += `&path=color:0066cc|weight:4|${pathParam}`;
  }
  return url;
}

/** End-to-end: geocode stop addresses in order, ask OSRM for the actual
 *  driving route between the ones that resolved, and build a printable
 *  static map image showing numbered drops + the road path + distance/
 *  travel time. Stops that can't be geocoded are dropped from the map
 *  (reported via unresolvedCount) rather than failing the whole page. */
export async function buildPrintableRouteMap(addresses: string[]): Promise<RouteMapResult> {
  const clean = addresses.map((a) => a.trim()).filter(Boolean);
  if (clean.length === 0) {
    return { imageUrl: null, distanceKm: null, durationMin: null, unresolvedCount: 0 };
  }

  const geocoded = await geocodeStops(clean);
  const points = geocoded.filter((p): p is GeoPoint => p !== null);
  const unresolvedCount = geocoded.length - points.length;

  if (points.length === 0) {
    return { imageUrl: null, distanceKm: null, durationMin: null, unresolvedCount };
  }
  if (points.length === 1) {
    return {
      imageUrl: buildStaticRouteMapUrl(points, null),
      distanceKm: null,
      durationMin: null,
      unresolvedCount,
    };
  }

  const route = await fetchRoute(points);
  return {
    imageUrl: buildStaticRouteMapUrl(points, route?.path ?? null),
    distanceKm: route?.distanceKm ?? null,
    durationMin: route?.durationMin ?? null,
    unresolvedCount,
  };
}
