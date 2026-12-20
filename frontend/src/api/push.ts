/** Web Push subscription API. Mirrors /push/*. */
import { http } from "@/api/client";

export interface PushSubscriptionKeys {
  p256dh: string;
  auth: string;
}

export interface PushSubscriptionCreate {
  endpoint: string;
  keys: PushSubscriptionKeys;
  user_agent?: string;
}

export interface PushSubscriptionRead {
  id: string;
  endpoint: string;
  created_at: string;
}

export const pushApi = {
  /** GET /push/vapid-key — public key for PushManager.subscribe. */
  vapidKey(): Promise<{ public_key: string }> {
    return http<{ public_key: string }>({ method: "GET", url: "/push/vapid-key" });
  },

  /** POST /push/subscriptions — idempotent on endpoint. */
  subscribe(payload: PushSubscriptionCreate): Promise<PushSubscriptionRead> {
    return http<PushSubscriptionRead>({
      method: "POST",
      url: "/push/subscriptions",
      data: payload,
    });
  },

  /** DELETE /push/subscriptions — remove one endpoint. */
  unsubscribe(endpoint: string): Promise<void> {
    return http<void>({
      method: "DELETE",
      url: "/push/subscriptions",
      data: { endpoint },
    });
  },
} as const;
