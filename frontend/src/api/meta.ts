/** Public metadata API.
 *
 * This module is for the small set of endpoints that don't require
 * authentication (e.g. the wilaya list used by the registration and
 * new-request forms). We mark each call as `_silent: true` so the
 * 401/403 global side effects don't fire — there's no token to clear
 * and no access-denied route to land on for a public endpoint.
 */
import { http } from "@/api/client";
import type { Wilaya } from "@/lib/algeria";

export const metaApi = {
  listWilayas: () =>
    http<{ items: Wilaya[] }>({
      url: "/meta/wilayas",
      method: "GET",
      _silent: true,
    }).then((r) => r.items),
};
