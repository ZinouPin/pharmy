import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { openSseStream } from "@/lib/sseClient";

/**
 * Tests for the fetch-based SSE client (F7).
 *
 * The client parses the standard `event: <name>\ndata: <json>\n\n` frame
 * format and dispatches named events via `addEventListener`, matching the
 * browser EventSource surface closely enough for the notification stream.
 */

interface MockResponseInit {
  status?: number;
  statusText?: string;
  /** Streamed chunks delivered to the reader in order. */
  chunks?: string[];
}

function makeFetchResponse(init: MockResponseInit = {}): Response {
  const status = init.status ?? 200;
  const chunks = init.chunks ?? [];
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });

  return new Response(stream, {
    status,
    statusText: init.statusText ?? "OK",
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("sseClient", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends the Authorization header (not a query-string token)", async () => {
    fetchSpy.mockResolvedValue(makeFetchResponse({ chunks: [] }));
    const handle = openSseStream("https://api.example.com/notifications/stream", {
      headers: { Authorization: "Bearer abc.def.ghi" },
    });
    await handle.done;
    handle.close();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchSpy.mock.calls[0]!;
    expect(calledUrl).toBe("https://api.example.com/notifications/stream");
    expect(String(calledUrl)).not.toContain("token=");
    expect(String(calledUrl)).not.toContain("abc.def.ghi");
    expect(calledInit.headers.Authorization).toBe("Bearer abc.def.ghi");
  });

  it("parses single complete frames and dispatches named events", async () => {
    fetchSpy.mockResolvedValue(
      makeFetchResponse({
        chunks: ['event: notification\ndata: {"id":"n1","type":"x"}\n\n'],
      }),
    );
    const handle = openSseStream("https://api.example.com/sse");
    const seen: string[] = [];
    handle.addEventListener("notification", (ev) => seen.push(ev.data));
    await handle.done;
    handle.close();
    expect(seen).toEqual(['{"id":"n1","type":"x"}']);
  });

  it("concatenates multi-line data fields with \\n", async () => {
    fetchSpy.mockResolvedValue(
      makeFetchResponse({
        chunks: ["event: msg\ndata: line1\ndata: line2\n\n"],
      }),
    );
    const handle = openSseStream("https://api.example.com/sse");
    let captured = "";
    handle.addEventListener("msg", (ev) => {
      captured = ev.data;
    });
    await handle.done;
    handle.close();
    expect(captured).toBe("line1\nline2");
  });

  it("buffers partial frames across chunks and dispatches when complete", async () => {
    fetchSpy.mockResolvedValue(
      makeFetchResponse({
        chunks: ["event: ping\ndata: ", '{"a":1}', "\n\n"],
      }),
    );
    const handle = openSseStream("https://api.example.com/sse");
    const seen: string[] = [];
    handle.addEventListener("ping", (ev) => seen.push(ev.data));
    await handle.done;
    handle.close();
    expect(seen).toEqual(['{"a":1}']);
  });

  it("ignores comment-only keep-alive frames", async () => {
    fetchSpy.mockResolvedValue(
      makeFetchResponse({
        chunks: [": keep-alive\n\nevent: ping\ndata: ok\n\n"],
      }),
    );
    const handle = openSseStream("https://api.example.com/sse");
    const seen: string[] = [];
    handle.addEventListener("ping", (ev) => seen.push(ev.data));
    await handle.done;
    handle.close();
    expect(seen).toEqual(["ok"]);
  });

  it("rejects done when the response is not 2xx", async () => {
    fetchSpy.mockResolvedValue(makeFetchResponse({ status: 401, statusText: "Unauthorized" }));
    const handle = openSseStream("https://api.example.com/sse");
    await expect(handle.done).rejects.toThrow(/401/);
    handle.close();
  });

  it("close() aborts an in-flight fetch via its AbortController", async () => {
    let abortObserved = false;
    fetchSpy.mockImplementation((_url, init) => {
      const signal = init?.signal as AbortSignal | undefined;
      return new Promise((_, reject) => {
        signal?.addEventListener("abort", () => {
          abortObserved = true;
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    });
    const handle = openSseStream("https://api.example.com/sse");
    handle.close();
    await handle.done.catch(() => undefined);
    expect(abortObserved).toBe(true);
  });

  it("removeEventListener stops further dispatch", async () => {
    fetchSpy.mockResolvedValue(
      makeFetchResponse({
        chunks: ["event: ping\ndata: first\n\nevent: ping\ndata: second\n\n"],
      }),
    );
    const handle = openSseStream("https://api.example.com/sse");
    const seen: string[] = [];
    const cb = (ev: { data: string }) => seen.push(ev.data);
    handle.addEventListener("ping", cb);
    // Remove immediately; the synchronous "frame arrived before remove"
    // race is fine — the assertion is that no event AFTER removal is seen.
    handle.removeEventListener("ping", cb);
    await handle.done;
    handle.close();
    expect(seen).toEqual([]);
  });
});
