import { useCallback, useEffect, useState } from "react";

import { toHttpError } from "@/api/client";
import { fetchBlobUrl } from "@/api/media";

/**
 * Coarse error category the hook surfaces to consumers. Components map this
 * to a user-facing string (the hook itself is i18n-agnostic).
 *
 *  - "timeout":  the request was aborted because it took too long. On slow
 *                mobile-4G-through-ngrok links this fires often; the user
 *                can retry. Note: the blob fetcher passes timeout: 0 to
 *                axios, so this only fires if the caller wraps the hook
 *                with their own AbortController OR if a future change
 *                re-introduces a global cap.
 *  - "network":  a connectivity-class failure (offline, DNS, reset, CORS).
 *  - "http":     the server responded with a non-2xx status (4xx/5xx).
 *                `httpStatus` carries the code.
 *  - "unknown":  anything else; message carries the raw error string.
 */
export type UseObjectUrlErrorKind = "timeout" | "network" | "http" | "unknown";

export interface UseObjectUrlError {
  kind: UseObjectUrlErrorKind;
  message: string;
  /** HTTP status when kind === "http". */
  httpStatus?: number;
}

interface State {
  url: string | null;
  loading: boolean;
  error: UseObjectUrlError | null;
  /** Re-triggers the fetch without changing the path. */
  retry: () => void;
}

/** Classify an unknown error into a UseObjectUrlError. */
function classifyError(err: unknown): UseObjectUrlError {
  const http = toHttpError(err);
  const status = typeof http.status === "number" ? http.status : 0;
  // axios-aborted / timeout: code "ERR_CANCELED" with status 0, or a
  // user-facing message containing "timeout". Check both.
  const isAbort =
    status === 0 && (http.message?.toLowerCase().includes("timeout") ||
      http.message?.toLowerCase().includes("canceled") ||
      http.message?.toLowerCase().includes("aborted"));
  if (isAbort) {
    return { kind: "timeout", message: http.message };
  }
  if (status >= 500 || status === 0) {
    return { kind: "network", message: http.message, httpStatus: status || undefined };
  }
  if (status >= 400) {
    return { kind: "http", message: http.message, httpStatus: status };
  }
  return { kind: "unknown", message: http.message };
}

/**
 * Loads an authenticated media path (prescription image / proof document) into
 * an object URL and revokes it on unmount/change. Components should render the
 * `url` in an <img>/<iframe> and show `loading`/`error` appropriately.
 *
 * The returned `retry()` re-triggers the fetch with the same path; useful for
 * "the image timed out, try again" recovery flows on slow mobile links.
 */
export function useObjectUrl(path: string | null): State {
  const [state, setState] = useState<Omit<State, "retry">>({
    url: null,
    loading: !!path,
    error: null,
  });
  // A nonce that bumps to force a re-fetch (used by retry()). Kept in its
  // own ref-style useState so the effect can depend on it without forcing
  // the path to change.
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    if (!path) {
      setState({ url: null, loading: false, error: null });
      return;
    }
    let revoked = false;
    let createdUrl: string | null = null;
    setState({ url: null, loading: true, error: null });

    void (async () => {
      try {
        const url = await fetchBlobUrl(path);
        if (revoked) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setState({ url, loading: false, error: null });
      } catch (err) {
        if (revoked) return;
        setState({ url: null, loading: false, error: classifyError(err) });
      }
    })();

    return () => {
      revoked = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [path, retryNonce]);

  const retry = useCallback(() => {
    setRetryNonce((n) => n + 1);
  }, []);

  return { ...state, retry };
}
