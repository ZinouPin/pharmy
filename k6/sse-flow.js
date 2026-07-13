// Pharmy — SSE notification load test (Phase F8.5 Part 13).
//
// Each VU holds a long-lived SSE connection for the test duration. k6
// counts each connection establishment (1 HTTP request) plus a single
// 30-second hold. The server-side connection timeout is 1h, so a test
// run is bounded by the test duration, not the server.
//
// Expected server footprint: each SSE connection holds an asyncio task
// + a Redis subscriber. Backend's worker thread pool size (50) and
// pids_limit (500) cap concurrent connections — see
// docker-compose.production.yml for the resource limits.
//
// Usage:
//   BASE_URL=https://staging.pharmy.example.com \
//     STAGE_TARGETS=200,500,1000,2000 \
//     k6 run k6/sse-flow.js

import http from "k6/http";
import { sseFlow, COMMON_THRESHOLDS } from "./lib/helpers.js";

export const options = {
  scenarios: {
    sse_ramp: {
      executor: "ramping-vus",
      stages: (__ENV.STAGE_TARGETS || "200,500,1000,2000")
        .split(",")
        .map((s) => ({ target: Number(s), duration: "60s" })),
      gracefulRampDown: "30s",
      exec: "sseFlow",
    },
  },
  // SSE thresholds differ — the connection time includes the full hold.
  thresholds: {
    ...COMMON_THRESHOLDS,
    http_req_duration: ["p(95)<3000"],  // first byte
  },
};

export { sseFlow };
export default function () {
  sseFlow();
}
