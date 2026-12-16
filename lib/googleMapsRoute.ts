/**
 * Builds a Google Maps multi-stop driving-directions URL for a sequence of
 * delivery stops, in the EXACT order given -- drop 1, 2, 3, ... as planned
 * on the Route Plan board. The order is never reordered/optimized by Google
 * (no `optimize:true`), since the drop sequence is deliberately set by the
 * planner and must be preserved. No API key needed -- this is the public
 * Maps "deep link" scheme.
 *
 * Returns null when there isn't enough information to build a route (no
 * stops at all).
 */
export function buildGoogleMapsRouteUrl(stops: string[]): string | null {
  const clean = stops.map((s) => s.trim()).filter(Boolean);
  if (clean.length === 0) return null;

  if (clean.length === 1) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(clean[0])}`;
  }

  const origin = clean[0];
  const destination = clean[clean.length - 1];
  const waypoints = clean.slice(1, -1);

  const params = new URLSearchParams({
    api: "1",
    origin,
    destination,
    travelmode: "driving",
  });
  if (waypoints.length > 0) {
    // Google's waypoints param is itself a list of addresses separated by
    // "|". Each address can still contain ordinary characters (commas,
    // spaces) -- only the whole param value gets URL-encoded by
    // URLSearchParams, which is what we want: encode everything except the
    // "|" separators between addresses.
    params.set("waypoints", waypoints.join("|"));
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/**
 * Public QR-code image (no API key) for a target URL, so a driver can scan
 * a printed itinerary and open the live Google Maps route on their phone --
 * printed paper has no clickable links.
 */
export function buildQrCodeUrl(targetUrl: string, size = 120): string {
  return `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&data=${encodeURIComponent(targetUrl)}`;
}
