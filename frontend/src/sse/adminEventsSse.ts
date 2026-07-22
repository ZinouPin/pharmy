/**
 * Fetch-based SSE client for the admin operations feed (F10).
 *
 * Mirrors `lib/sseClient.ts` but adds:
 *   * exponential-backoff reconnect with jitter (1s → 30s, 10 attempts)
 *   * an `onEvent` callback the consumer can use to push events into
 *     a React Query cache (mutate / setQueryData) without owning
 *     the connection lifecycle
 *   * a "connected" flag for the consumer to show a "live" indicator
 *
 * The token travels in the `Authorization` header — see
 * `lib/sseClient.ts` for why this is mandatory. The browser's native
 * EventSource cannot set headers, so we use fetch + ReadableStream.
 */
import { openSseStream, type SseClientHandle, type SseMessageEvent } from "@/lib/sseClient";

export interface AdminEventStreamCallbacks {
  onConnected?: () => void;
  onDisconnected?: () => void;
  onEvent?: (event: { type: string; payload: Record<string, unknown> }) => void;
  onError?: (err: Error) => void;
  /** Override the JWT (default: read from tokenStore). */
  getToken?: () => string | null;
}

export interface AdminEventStreamOptions extends AdminEventStreamCallbacks {
  url: string;
  baseIntervalMs?: number;
  maxIntervalMs?: number;
  maxAttempts?: number;
  jitterMs?: number;
}

const DEFAULT_BASE = 1000;
const DEFAULT_MAX = 30_000;
const DEFAULT_MAX_ATTEMPTS = 10;
const DEFAULT_JITTER = 1000;

export class AdminEventStream {
  private handle: SseClientHandle | null = null;
  private currentToken: string | null = null;
  private attempt = 0;
  private closed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly options: Required<
    Pick<
      AdminEventStreamOptions,
      "baseIntervalMs" | "maxIntervalMs" | "maxAttempts" | "jitterMs"
    >
  > &
    AdminEventStreamCallbacks & { url: string };

  constructor(options: AdminEventStreamOptions) {
    this.options = {
      baseIntervalMs: options.baseIntervalMs ?? DEFAULT_BASE,
      maxIntervalMs: options.maxIntervalMs ?? DEFAULT_MAX,
      maxAttempts: options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
      jitterMs: options.jitterMs ?? DEFAULT_JITTER,
      url: options.url,
      onConnected: options.onConnected,
      onDisconnected: options.onDisconnected,
      onEvent: options.onEvent,
      onError: options.onError,
      getToken: options.getToken,
    };
  }

  start(): void {
    this.closed = false;
    this.attempt = 0;
    this.openOnce();
  }

  stop(): void {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.handle) {
      try {
        this.handle.close();
      } catch {
        // ignore
      }
      this.handle = null;
    }
  }

  private openOnce(): void {
    if (this.closed) return;
    this.currentToken =
      this.options.getToken?.() ??
      (typeof window !== "undefined"
        ? window.sessionStorage.getItem("pharmy_access_token")
        : null);
    if (!this.currentToken) {
      // No token → no reconnect. The auth state must be settled
      // before we open an SSE stream.
      this.options.onError?.(new Error("admin-event: no token"));
      return;
    }
    const handle = openSseStream(this.options.url, {
      headers: { Authorization: `Bearer ${this.currentToken}` },
    });
    this.handle = handle;

    let hadConnected = false;

    handle.addEventListener("connected", () => {
      hadConnected = true;
      this.attempt = 0;
      this.options.onConnected?.();
    });

    handle.addEventListener("admin_event", (ev: SseMessageEvent) => {
      try {
        const parsed: unknown = JSON.parse(ev.data);
        if (parsed && typeof parsed === "object") {
          this.options.onEvent?.(parsed as { type: string; payload: Record<string, unknown> });
        }
      } catch (err) {
        this.options.onError?.(err as Error);
      }
    });

    handle.addEventListener("error", (ev: SseMessageEvent) => {
      this.options.onError?.(new Error(`admin-event: ${ev.data}`));
    });

    void handle.done
      .then(() => {
        this.options.onDisconnected?.();
        if (!this.closed && hadConnected) {
          this.scheduleReconnect();
        }
      })
      .catch((err: unknown) => {
        this.options.onError?.(err as Error);
        this.options.onDisconnected?.();
        if (!this.closed) {
          this.scheduleReconnect();
        }
      });
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    if (this.attempt >= this.options.maxAttempts) {
      this.options.onError?.(new Error("admin-event: max reconnect attempts reached"));
      return;
    }
    this.attempt += 1;
    const base = Math.min(
      this.options.maxIntervalMs,
      this.options.baseIntervalMs * 2 ** (this.attempt - 1),
    );
    const jitter = Math.floor(Math.random() * this.options.jitterMs);
    const delay = base + jitter;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openOnce();
    }, delay);
  }
}
