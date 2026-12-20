/**
 * SSE-over-fetch client (F7).
 *
 * Why this exists
 * ---------------
 * The browser's native ``EventSource`` API cannot set the ``Authorization``
 * header, which forces SSE endpoints to accept the access token in the URL
 * query string. Tokens in URLs are a privacy and operational hazard:
 *
 *   * Reverse-proxy access logs (nginx ``$request``, CDN logs) record the
 *     full URL including the query string, so the bearer token lands in
 *     every log line for the duration of the open stream.
 *   * APM / error-tracking tools (Sentry, DataDog, etc.) capture the full
 *     request URL on slow or failed events, again exposing the token.
 *   * Browsers echo the URL in the ``Referer`` header to any same-origin
 *     sub-resource the page later requests.
 *   * Server-side: the token sits in the connection path, so even a
 *     path-only access log leaks it once the path includes the query.
 *
 * This module implements the minimal subset of the SSE wire protocol the
 * app needs, using ``fetch`` so the token travels in the ``Authorization``
 * header where it belongs.
 *
 * Wire protocol implemented
 * -------------------------
 * SSE frames are ``event: <name>\ndata: <json>\n\n``. Blank lines separate
 * frames. Comment lines start with ``:`` and are ignored by EventSource but
 * still flush the socket — we treat them as keep-alives.
 *
 * Limitations vs EventSource
 * --------------------------
 *   * No automatic reconnect — the caller decides when to reconnect (the
 *     ``AbortController`` is exposed so a reconnection loop is straightforward).
 *   * No `Last-Event-ID` resume — server doesn't emit ids yet, and we never
 *     dropped the polling safety net. If the server later adds ``id:`` lines
 *     we can wire resume via ``Last-Event-ID``.
 *   * Custom event names are dispatched by ``addEventListener(name, cb)``
 *     on the returned handle, matching the EventSource surface.
 */

export interface SseClientHandle {
  addEventListener(type: string, listener: (event: SseMessageEvent) => void): void;
  removeEventListener(type: string, listener: (event: SseMessageEvent) => void): void;
  /** Close the underlying fetch and release resources. */
  close(): void;
  /** Resolves when the stream closes (or with the error if it failed). */
  done: Promise<void>;
}

export interface SseMessageEvent {
  /** Event name from the `event:` line. Defaults to "message". */
  type: string;
  /** Decoded UTF-8 text from the `data:` line(s), joined with "\n". */
  data: string;
}

/**
 * Open an SSE connection over `fetch` and stream parsed events to handlers.
 *
 * @param url     The endpoint to connect to. The token MUST NOT be in the URL.
 * @param init    `fetch` options. Caller is expected to set `headers.Authorization`.
 *                `signal` may be an external AbortController for caller-driven cancel.
 */
export function openSseStream(url: string, init: RequestInit = {}): SseClientHandle {
  const listeners = new Map<string, Set<(event: SseMessageEvent) => void>>();
  let controller: AbortController | null = null;
  let closed = false;

  // Ensure we have an AbortController even if the caller didn't pass one.
  controller = new AbortController();
  const signal = init.signal
    ? combineSignals(init.signal, controller.signal)
    : controller.signal;

  const fetchInit: RequestInit = {
    ...init,
    signal,
    headers: {
      Accept: "text/event-stream",
      ...(init.headers ?? {}),
    },
  };

  const done = (async (): Promise<void> => {
    let res: Response;
    try {
      res = await fetch(url, fetchInit);
    } catch (err) {
      if (closed) return;
      dispatch("error", makeEvent("error", String((err as Error)?.message ?? err)));
      throw err;
    }
    if (closed) return;
    if (!res.ok) {
      // Reject with a synthetic error so the caller's `done` promise rejects.
      const reason = `sse http ${res.status}`;
      dispatch("error", makeEvent("error", reason));
      throw new Error(reason);
    }
    if (!res.body) {
      throw new Error("sse empty body");
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";

    try {
      while (!closed) {
        const { value, done: streamDone } = await reader.read();
        if (streamDone) return;
        if (value === undefined) continue;
        buffer += decoder.decode(value, { stream: true });
        // Process complete frames (terminated by a blank line). Anything left
        // in the buffer is a partial frame — wait for more bytes.
        let idx: number;
        // eslint-disable-next-line no-cond-assign
        while ((idx = buffer.indexOf("\n\n")) >= 0) {
          const raw = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          parseAndDispatch(raw);
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // reader may already be released if the stream was cancelled.
      }
    }
  })();

  function parseAndDispatch(raw: string): void {
    // An SSE frame is a sequence of "field: value" lines. We only consume the
    // subset the app uses: "event:" and "data:". Comment lines (":") and
    // unknown fields are ignored (matches the EventSource behaviour).
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of raw.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      if (colon < 0) continue;
      const field = line.slice(0, colon);
      let value = line.slice(colon + 1);
      // Per spec, a single leading space after the colon is stripped.
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "event") eventName = value;
      else if (field === "data") dataLines.push(value);
    }
    if (dataLines.length === 0) return;
    dispatch(eventName, makeEvent(eventName, dataLines.join("\n")));
  }

  function dispatch(type: string, ev: SseMessageEvent): void {
    const set = listeners.get(type);
    if (!set) return;
    // Snapshot the listeners so a handler that calls removeEventListener
    // doesn't disturb the iteration (matches EventSource semantics).
    for (const cb of Array.from(set)) {
      try {
        cb(ev);
      } catch {
        // A throwing listener must not break the stream.
      }
    }
  }

  function makeEvent(type: string, data: string): SseMessageEvent {
    return { type, data };
  }

  return {
    addEventListener(type, listener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    close() {
      if (closed) return;
      closed = true;
      controller?.abort();
    },
    done,
  };
}

/** Combine two AbortSignals into one. Either firing aborts the result. */
function combineSignals(a: AbortSignal, b: AbortSignal): AbortSignal {
  if (a.aborted || b.aborted) return a;
  const c = new AbortController();
  const onAbort = () => c.abort();
  a.addEventListener("abort", onAbort, { once: true });
  b.addEventListener("abort", onAbort, { once: true });
  return c.signal;
}
