/**
 * Authenticated media loader (F1.4).
 *
 * Prescription images and proof documents are served behind authentication
 * (GET /requests/{id}/image, GET /admin/pharmacists/{id}/document). They can't
 * be put directly into <img src> because that won't carry the Bearer token.
 *
 * We fetch them as a blob via the authenticated axios client and expose an
 * object URL. Components must revoke the URL when done (see useObjectUrl).
 *
 * NOTE: `timeout: 0` overrides the global axios 20s default for media fetches.
 * Phone-camera prescription photos can be 5–10 MB; on mobile 4G through
 * ngrok, a single transfer regularly exceeds 20s. Disabling the cap lets the
 * image stream as long as the network allows. Users can cancel by navigating
 * away. All non-media requests (login, JSON CRUD, health probes) keep the
 * standard 20s budget.
 */
import { api } from "@/api/client";

export async function fetchBlobUrl(path: string): Promise<string> {
  const response = await api.get<Blob>(path, {
    responseType: "blob",
    timeout: 0,
  });
  return URL.createObjectURL(response.data);
}

/** Guess whether a path looks like an image based on extension (best-effort). */
export function looksLikeImage(path: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(path);
}
