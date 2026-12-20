/**
 * Google Maps directions URL builder.
 *
 * The navigation perk (Phase F9.4) lets a patient who accepts a pharmacy's
 * YES response get Google Maps directions to the pharmacy's address. We
 * use the official ``google.com/maps/dir/?api=1`` URL format so the link
 * works on desktop (opens maps.google.com) and mobile (opens the native
 * Maps app if installed, falls back to the web app).
 *
 * The ``api=1`` query parameter is the documented "URL builder API" that
 * Google supports for app-to-app handoff; ``destination`` accepts a
 * free-form address string which Google geocodes on the client side
 * (no API key needed for the basic handoff).
 */
export function buildGoogleMapsDirectionsUrl(address: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    address,
  )}`;
}
