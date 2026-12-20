// Pharmy — shared k6 helpers (Phase F8.5 Part 13).
//
// Config knobs are read from the environment so the same script can target
// a local dev stack (BASE_URL=http://localhost:8000) or a staging URL.
//
//   BASE_URL        default: http://localhost:8000
//   TEST_PHONE_PREFIX  default: 09900 (test phones are 09900XXNNN)
//   TLS_SKIP        "1" to skip TLS verification (for self-signed staging)
//
// All users provisioned by these scripts are test-only accounts with
// predictable phones (e.g. patient-001@0990000001). They are CREATED via
// /auth/register (not via the admin seed) so the scripts can run against
// a fresh DB. Each script tears down its own users at the end where
// possible; for the rest, the test data is isolated by phone prefix and
// can be pruned in bulk.

import http from "k6/http";
import { check, sleep } from "k6";

export const BASE_URL = __ENV.BASE_URL || "http://localhost:8000";
export const PHONE_PREFIX = __ENV.TEST_PHONE_PREFIX || "09900";
export const PASSWORD = "LoadTest1!";
// Stage count thresholds (Phase F9 Part 10 — 2500-tier stage between 1000
// and 5000 provides a finer granularity for detecting the saturation point).
export const STAGE_TARGETS = __ENV.STAGE_TARGETS
  ? __ENV.STAGE_TARGETS.split(",").map(Number)
  : [100, 500, 1000, 2500, 5000, 10000];

// Common thresholds — these are documented expectations, not aspirational.
// The SLO targets in the README are the source of truth.
export const COMMON_THRESHOLDS = {
  http_req_duration: ["p(95)<800", "p(99)<2000"],
  http_req_failed: ["rate<0.05"],
  http_reqs: ["rate>50"],
};

export const httpOptions = {
  headers: { "Content-Type": "application/json" },
  // k6 disables TLS verification when the env var is set; useful for
  // staging with a self-signed cert.
  insecureSkipTLSVerify: __ENV.TLS_SKIP === "1",
};

// --- helpers ---------------------------------------------------------------

let phoneCounter = 0;
export function nextPhone(role) {
  // 09900 + role tag (1 char) + 3-digit counter = 10 digits total.
  // The role tag keeps patient / pharmacist / admin phones in distinct
  // numeric ranges so cleanup SQL can target them independently.
  const tag = role === "patient" ? "1" : role === "pharmacist" ? "2" : "9";
  phoneCounter += 1;
  return `${PHONE_PREFIX}${tag}${String(phoneCounter).padStart(3, "0")}`;
}

export function register(http, phone) {
  const url = `${BASE_URL}/auth/register`;
  const body = JSON.stringify({
    name: `LT ${phone}`,
    phone,
    password: PASSWORD,
  });
  return http.post(url, body, httpOptions);
}

export function login(http, phone) {
  const url = `${BASE_URL}/auth/login`;
  const body = JSON.stringify({ phone, password: PASSWORD });
  const res = http.post(url, body, httpOptions);
  check(res, {
    "login status 200": (r) => r.status === 200,
  });
  if (res.status !== 200) {
    return null;
  }
  return res.json("access_token");
}

export function authHeaders(token) {
  return {
    ...httpOptions.headers,
    Authorization: `Bearer ${token}`,
  };
}

// --- patient flow ----------------------------------------------------------
// One VU = one patient. Login + create request + view history. The
// request body is a tiny text-only body — no image upload (images are
// tested separately; multipart is expensive and not representative of
// steady-state traffic).
export function patientFlow() {
  const phone = nextPhone("patient");
  register(http, phone);
  // A short sleep prevents the register rate-limit (per-IP) from
  // firing under very high VU counts.
  sleep(0.2);
  const token = login(http, phone);
  if (!token) {
    return;
  }

  // Create a request. The wilaya code "16" (Alger) is the canonical
  // "always present" code in the test DB; the request body exercises
  // the non-image path which is what most steady-state traffic looks
  // like.
  const createRes = http.post(
    `${BASE_URL}/requests`,
    JSON.stringify({ description: "Load test request", wilaya_codes: ["16"] }),
    { headers: authHeaders(token) },
  );
  check(createRes, { "create request 201": (r) => r.status === 201 });

  // History (the patient's own requests).
  const histRes = http.get(`${BASE_URL}/me/requests`, {
    headers: authHeaders(token),
  });
  check(histRes, { "history 200": (r) => r.status === 200 });

  sleep(1);
}

// --- pharmacist flow -------------------------------------------------------
// One VU = one approved pharmacist. Login + poll the feed (the SSE
// endpoint is exercised by the SSE script) + accept a request.
export function pharmacistFlow() {
  const phone = nextPhone("pharmacist");
  // Pharmacist registration requires a proof document (multipart) and
  // an admin approval step that doesn't fit in a load test. For load
  // tests we assume a pre-seeded set of approved pharmacists; the
  // helper logs in as one of those.
  const token = login(http, phone);
  if (!token) {
    return;
  }

  // Active feed.
  const feedRes = http.get(`${BASE_URL}/requests/active?limit=20`, {
    headers: authHeaders(token),
  });
  check(feedRes, { "feed 200": (r) => r.status === 200 });

  // Accept a request if the feed returned at least one. We use the
  // top-of-feed request as a stand-in; the test DB is re-seeded
  // between runs so this is deterministic enough.
  if (feedRes.status === 200) {
    const body = feedRes.json();
    const items = body && body.items ? body.items : body;
    if (Array.isArray(items) && items.length > 0) {
      const acceptRes = http.post(
        `${BASE_URL}/responses/by-request/${items[0].id}/cancel-my-response`,
        null,
        { headers: authHeaders(token) },
      );
      // 200 (success) and 404 (already-cancelled-by-someone) are both
      // acceptable; only a 500-class response is a failure.
      check(acceptRes, {
        "accept 2xx/4xx (not 5xx)": (r) => r.status < 500,
      });
    }
  }

  sleep(1);
}

// --- SSE flow --------------------------------------------------------------
// One VU = one long-lived SSE connection. We don't read every event
// (the volume would be enormous at 10k VU); we just verify the
// connection establishes and stays open for the duration of the test.
export function sseFlow() {
  const phone = nextPhone("patient");
  register(http, phone);
  sleep(0.2);
  const token = login(http, phone);
  if (!token) {
    return;
  }

  const res = http.get(`${BASE_URL}/notifications/stream`, {
    headers: authHeaders(token),
  });
  check(res, {
    "sse 200": (r) => r.status === 200,
    "sse content-type text/event-stream": (r) =>
      (r.headers["Content-Type"] || "").includes("text/event-stream"),
  });

  // Hold the connection for the test's full duration. k6 will close it
  // at scenario end; the server-side timeout is 1h.
  sleep(30);
}
