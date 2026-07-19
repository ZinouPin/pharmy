/**
 * Patient medication-request hooks (F3.1 – F3.10).
 *
 * Queries and mutations for the patient request loop, backed by the real
 * /requests/* and /responses/* endpoints. The invalidation map keeps every
 * affected cache fresh after a mutation:
 *
 *   create/extend/accept/delete → requests.* + dashboard.patient + responses.* + notifications
 *
 * Patient-facing responses come from the privacy-safe
 * `GET /my-requests/{id}/responses` (no pharmacist identity leaks).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { toast } from "sonner";

import { keys, requestsApi, responsesApi } from "@/api";
import { toHttpError } from "@/api/client";
import type { HttpError } from "@/api/client";
import type { UploadProgress } from "@/api/upload";
import { bus } from "@/lib/crossTab";
import type {
  AcceptResponseResult,
  MedicationRequestRead,
} from "@/types/domain";

/* ------------------------------------------------------------- queries */

/** Patient's active requests (GET /requests/me). */
export function useMyRequests() {
  return useQuery({
    queryKey: keys.requests.mine(),
    queryFn: () => requestsApi.mine(),
    // Poll so responses from a pharmacist on another device show up without
    // a manual refresh. Mirrors the pharmacist feed cadence; safe because
    // the endpoint is cheap and the read is privacy-safe.
    refetchInterval: 15_000,
  });
}

/** Patient's terminal requests (GET /requests/history). */
export function usePatientHistory() {
  return useQuery({
    queryKey: keys.requests.history("patient"),
    queryFn: () => requestsApi.patientHistory(),
    // Keep the history tab fresh so a fulfilled or expired request appears
    // without a manual refresh.
    refetchInterval: 15_000,
  });
}

/** Request detail (GET /requests/{id}). */
export function useRequestDetail(id: string | undefined) {
  return useQuery({
    queryKey: keys.requests.detail(id ?? ""),
    queryFn: () => requestsApi.detail(id as string),
    enabled: Boolean(id),
    // Keep detail fresh while the patient has the page open; a pharmacist
    // accepting on another PC will surface here within one tick.
    refetchInterval: 15_000,
  });
}

/** Privacy-safe responses for a request (GET /my-requests/{id}/responses). */
export function useRequestResponses(requestId: string | undefined) {
  return useQuery({
    queryKey: keys.requests.responses(requestId ?? ""),
    queryFn: () => responsesApi.myRequestResponses(requestId as string),
    enabled: Boolean(requestId),
    // Primary fix: previously this query relied solely on refetchOnWindowFocus,
    // so a patient on /patient/request/:id saw nothing until they alt-tabbed.
    // Polling here matches the freshness expectation in the blueprint
    // (responses list grows in real time) without requiring backend push.
    refetchInterval: 15_000,
  });
}

/* ----------------------------------------------------------- mutations */

/** Snapshot returned from useExtendRequest's onMutate for rollback. */
interface ExtendContext {
  previous: MedicationRequestRead | undefined;
}

/** The set of caches touched by any request mutation. */
function invalidateAfterRequestChange(
  queryClient: ReturnType<typeof useQueryClient>,
  requestId?: string,
) {
  // List/history + dashboards always change.
  void queryClient.invalidateQueries({ queryKey: keys.requests.all });
  void queryClient.invalidateQueries({ queryKey: keys.dashboard.patient() });
  if (requestId) {
    // The detail + responses for this specific request.
    void queryClient.invalidateQueries({ queryKey: keys.requests.detail(requestId) });
    void queryClient.invalidateQueries({ queryKey: keys.requests.responses(requestId) });
  }
  // Notifications (a fulfill/expire emits one server-side).
  void queryClient.invalidateQueries({ queryKey: keys.notifications.all });
}

/**
 * Fan out the request-lifecycle invalidation to OTHER tabs over the cross-tab
 * bus. Mirrors `invalidateAfterRequestChange` but for sibling tabs:
 *  - `keys.requests.all` cascades to the pharmacist feed/search/detail cache
 *    on their tab, so updates from a patient action appear without a manual
 *    refresh.
 *  - Every touch affects pharmacist analytics + history + notifications.
 */
function broadcastRequestChange(requestId?: string): void {
  const keysToInvalidate: (readonly unknown[])[] = [
    keys.requests.all,
    keys.responses.pharmacistHistory(),
    keys.analytics.pharmacist(),
    keys.notifications.unreadCount(),
    keys.notifications.all,
  ];
  if (requestId) {
    keysToInvalidate.push(
      keys.requests.detail(requestId),
      keys.requests.responses(requestId),
    );
  }
  bus.emit(keysToInvalidate);
}

export interface CreateRequestInput {
  image: File;
  description?: string;
  with_chifa: boolean;
  /** Prescription type the patient chose ("full" photo, or "specific" name).
   *  Ignored for non-prescription requests. */
  prescription_mode?: "full" | "specific";
  /** Request type discriminator. Default "prescription". Set to
   *  "medication" for a medication-photo upload, which triggers
   *  server-side AI validation. */
  request_type?: "prescription" | "medication";
  /** When true, the request enters pending_manual_review for admin moderation.
   *  Prescription-only — ignored for medication requests. */
  manual_review?: boolean;
  /** Wilaya codes the patient wants this request diffused to. */
  wilaya_codes: string[];
  onProgress?: (progress: UploadProgress) => void;
  signal?: AbortSignal;
}

/**
 * Create a medication request with progress + cancellation (F3.2 / F3.3).
 *
 * Not a vanilla useMutation: the mutationFn returns the upload handle so the
 * component can both `mutate()` and read a stable `cancel()` ref. We expose
 * `progress` and `cancel` for that reason.
 */
export function useCreateRequest() {
  const queryClient = useQueryClient();
  // Keep the in-flight cancel handle on a ref so the returned `cancel()`
  // always sees the LATEST handle. A plain `let` in the hook body would reset
  // to null on every render, so the Cancel button (which captures `cancel`
  // from an earlier render) would close over a stale null and fail to abort
  // the upload.
  const currentCancelRef = useRef<(() => void) | null>(null);

  const mutation = useMutation<MedicationRequestRead, HttpError, CreateRequestInput>({
    mutationFn: (input) => {
      const handle = requestsApi.createWithProgress({
        image: input.image,
        description: input.description,
        with_chifa: input.with_chifa,
        prescription_mode: input.prescription_mode,
        request_type: input.request_type,
        manual_review: input.manual_review,
        wilaya_codes: input.wilaya_codes,
        onProgress: input.onProgress,
        signal: input.signal,
      });
      currentCancelRef.current = handle.cancel;
      return handle.promise;
    },
    onSuccess: (created) => {
      invalidateAfterRequestChange(queryClient, created.id);
      broadcastRequestChange(created.id);
      toast.success("Request posted. Pharmacists nearby can now respond.");
    },
    onError: (error) => {
      // Network cancellation is expected when the user hits Cancel.
      if (error.status === 0) return;
      toast.error(error.message || "We couldn't post your request.");
    },
    onSettled: () => {
      currentCancelRef.current = null;
    },
  });

  return {
    ...mutation,
    /** Cancel the in-flight upload (no-op if already settled). */
    cancel: () => {
      currentCancelRef.current?.();
    },
  };
}

/**
 * Extend a request by +24h (F3.8). Optimistically bumps the expiry + count so
 * the countdown jumps immediately, then rolls back on 409/403.
 */
export function useExtendRequest() {
  const queryClient = useQueryClient();

  return useMutation<MedicationRequestRead, HttpError, string, ExtendContext>({
    mutationFn: (id) => requestsApi.extend(id),
    onMutate: async (id): Promise<ExtendContext> => {
      await queryClient.cancelQueries({ queryKey: keys.requests.detail(id) });
      const previous = queryClient.getQueryData<MedicationRequestRead>(
        keys.requests.detail(id),
      );
      if (previous) {
        // Optimistic: revive + add 24h + increment. The server is authoritative.
        const expiresAt = new Date(
          new Date(previous.expires_at).getTime() + 24 * 60 * 60 * 1000,
        ).toISOString();
        queryClient.setQueryData<MedicationRequestRead>(keys.requests.detail(id), {
          ...previous,
          status: "active",
          expires_at: expiresAt,
          extension_count: previous.extension_count + 1,
        });
      }
      return { previous };
    },
    onError: (error, id, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(keys.requests.detail(id), ctx.previous);
      }
      if (error.status === 409) {
        toast.error("This request can't be extended again.");
      } else if (error.status === 403) {
        toast.error("You don't own this request.");
      } else if (error.status !== 0) {
        toast.error(error.message || "We couldn't extend this request.");
      }
    },
    onSuccess: (updated, id) => {
      queryClient.setQueryData(keys.requests.detail(id), updated);
      invalidateAfterRequestChange(queryClient, id);
      broadcastRequestChange(id);
      toast.success("Request extended by 24 hours.");
    },
  });
}

/**
 * Accept a pharmacy response → request moves to pending_fulfillment (F3.10).
 *
 * Phase 17 — accepting no longer immediately fulfils the request. The
 * responding pharmacist must call POST /requests/{id}/confirm-fulfillment
 * to flip the request to ``fulfilled``. The patient can roll back via
 * :func:`useCancelAcceptance`.
 *
 * Invalidates request + responses + dashboard after success.
 */
export function useAcceptResponse() {
  const queryClient = useQueryClient();

  return useMutation<AcceptResponseResult, HttpError, { responseId: string; requestId: string }>({
    mutationFn: ({ responseId }) => responsesApi.accept(responseId),
    onError: (error, vars) => {
      if (error.status === 409) {
        // Two flavours of 409 now: "already fulfilled" and "already
        // accepted (cancel first)". Surface a neutral message; the detail
        // string from the backend is informative enough.
        toast.error(error.message || "This request can't be accepted right now.");
      } else if (error.status === 404) {
        toast.error("That response is no longer available.");
      } else if (error.status === 403) {
        toast.error("You don't own this request.");
      } else if (error.status !== 0) {
        toast.error(error.message || "We couldn't accept that response.");
      }
      // Re-fetch so the UI reflects the authoritative server state.
      void queryClient.invalidateQueries({ queryKey: keys.requests.detail(vars.requestId) });
      void queryClient.invalidateQueries({ queryKey: keys.requests.responses(vars.requestId) });
    },
    onSuccess: (_result, vars) => {
      invalidateAfterRequestChange(queryClient, vars.requestId);
      broadcastRequestChange(vars.requestId);
      toast.success("Response accepted — waiting for the pharmacy to confirm.");
    },
  });
}

/**
 * Cancel a pending acceptance (Phase 17 / F3.10).
 *
 * Rolls the request from ``pending_fulfillment`` back to ``active`` and
 * clears ``accepted_response_id``. Optimistic: the detail cache flips
 * immediately and rolls back on 409.
 */
export function useCancelAcceptance() {
  const queryClient = useQueryClient();

  return useMutation<
    AcceptResponseResult,
    HttpError,
    { responseId: string; requestId: string },
    { previous?: MedicationRequestRead }
  >({
    mutationFn: ({ responseId }) => responsesApi.cancelAcceptance(responseId),
    onMutate: async ({ requestId }): Promise<{ previous?: MedicationRequestRead }> => {
      await queryClient.cancelQueries({ queryKey: keys.requests.detail(requestId) });
      const previous = queryClient.getQueryData<MedicationRequestRead>(
        keys.requests.detail(requestId),
      );
      if (previous) {
        queryClient.setQueryData<MedicationRequestRead>(
          keys.requests.detail(requestId),
          {
            ...previous,
            status: "active",
            accepted_response_id: null,
          },
        );
      }
      return { previous };
    },
    onError: (error, vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(keys.requests.detail(vars.requestId), ctx.previous);
      }
      if (error.status === 409) {
        toast.error(
          error.message ||
            "Cancellation is only valid while waiting on pharmacist confirmation.",
        );
      } else if (error.status === 404) {
        toast.error("That response is no longer available.");
      } else if (error.status === 403) {
        toast.error("You don't own this request.");
      } else if (error.status !== 0) {
        toast.error(error.message || "We couldn't cancel that acceptance.");
      }
      void queryClient.invalidateQueries({ queryKey: keys.requests.detail(vars.requestId) });
      void queryClient.invalidateQueries({ queryKey: keys.requests.responses(vars.requestId) });
    },
    onSuccess: (_result, vars) => {
      invalidateAfterRequestChange(queryClient, vars.requestId);
      broadcastRequestChange(vars.requestId);
      toast.success("Acceptance cancelled — your request is open again.");
    },
  });
}

/**
 * Patient confirms they received the medication (Phase 17 extension).
 *
 * Transitions ``pending_fulfillment`` → ``fulfilled`` and bumps
 * ``fulfillment_cycles``. Capped at 2 cycles — the 3rd attempt returns
 * 409. The patient also gets a confirmation toast.
 */
export function useConfirmFulfillmentByPatient() {
  const queryClient = useQueryClient();

  return useMutation<MedicationRequestRead, HttpError, string>({
    mutationFn: (requestId) => requestsApi.confirmFulfillment(requestId),
    onError: (error, requestId) => {
      if (error.status === 409) {
        // Could be "already fulfilled" or "maximum 2 confirmation cycles".
        if (/maximum of 2/i.test(error.message)) {
          toast.error("This request has reached the maximum of 2 confirmations.");
        } else {
          toast.error(error.message || "This request can't be confirmed right now.");
        }
      } else if (error.status === 404) {
        toast.error("This request is no longer available.");
      } else if (error.status === 403) {
        toast.error("You don't own this request.");
      } else if (error.status !== 0) {
        toast.error(error.message || "We couldn't confirm that fulfilment.");
      }
      void queryClient.invalidateQueries({ queryKey: keys.requests.detail(requestId) });
    },
    onSuccess: (updated, requestId) => {
      queryClient.setQueryData<MedicationRequestRead>(
        keys.requests.detail(requestId),
        updated,
      );
      invalidateAfterRequestChange(queryClient, requestId);
      broadcastRequestChange(requestId);
      toast.success("Marked as fulfilled. The pharmacy has been notified.");
    },
  });
}

/**
 * Either party re-opens a fulfilled request.
 *
 * Transitions ``fulfilled`` → ``active`` and clears
 * ``accepted_response_id`` + ``fulfilled_at`` + ``fulfilled_by_response_id``.
 * The cycle counter is preserved (so a request that's been confirmed
 * twice can't be re-confirmed a third time). The OTHER party receives a
 * ``fulfillment_reversed`` notification; the actor does not.
 */
export function useUndoFulfillment() {
  const queryClient = useQueryClient();

  return useMutation<
    MedicationRequestRead,
    HttpError,
    string,
    { previous?: MedicationRequestRead }
  >({
    mutationFn: (requestId) => requestsApi.undoFulfillment(requestId),
    onMutate: async (requestId): Promise<{ previous?: MedicationRequestRead }> => {
      await queryClient.cancelQueries({ queryKey: keys.requests.detail(requestId) });
      const previous = queryClient.getQueryData<MedicationRequestRead>(
        keys.requests.detail(requestId),
      );
      if (previous) {
        // Optimistic: flip the detail cache to active immediately.
        queryClient.setQueryData<MedicationRequestRead>(
          keys.requests.detail(requestId),
          {
            ...previous,
            status: "active",
            accepted_response_id: null,
            fulfilled_at: null,
            fulfilled_by_response_id: null,
          },
        );
      }
      return { previous };
    },
    onError: (error, requestId, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(keys.requests.detail(requestId), ctx.previous);
      }
      if (error.status === 409) {
        toast.error(
          error.message ||
            "This request is no longer fulfilled. The other party may have already undone it.",
        );
      } else if (error.status === 404) {
        toast.error("This request is no longer available.");
      } else if (error.status === 403) {
        toast.error("You can't undo this fulfilment.");
      } else if (error.status !== 0) {
        toast.error(error.message || "We couldn't undo that fulfilment.");
      }
      void queryClient.invalidateQueries({ queryKey: keys.requests.detail(requestId) });
    },
    onSuccess: (updated, requestId) => {
      queryClient.setQueryData<MedicationRequestRead>(
        keys.requests.detail(requestId),
        updated,
      );
      invalidateAfterRequestChange(queryClient, requestId);
      broadcastRequestChange(requestId);
      toast.success("Reopened. The other party has been notified.");
    },
  });
}

/**
 * Permanently delete a patient's own request (active or expired only).
 * The caller navigates away after success; this hook only invalidates + toasts.
 */
export function useDeleteRequest() {
  const queryClient = useQueryClient();

  return useMutation<void, HttpError, string>({
    mutationFn: (id) => requestsApi.delete(id),
    onError: (error) => {
      if (error.status === 403) {
        toast.error("You don't own this request.");
      } else if (error.status === 409) {
        toast.error("A fulfilled request can't be deleted.");
      } else if (error.status !== 0) {
        toast.error(error.message || "We couldn't delete this request.");
      }
    },
    onSuccess: (_void, id) => {
      invalidateAfterRequestChange(queryClient, id);
      broadcastRequestChange(id);
      toast.success("Request deleted.");
    },
  });
}

/** Normalized error message for display in catch sites that don't use a hook. */
export function requestErrorMessage(err: unknown): string {
  return toHttpError(err).message;
}
