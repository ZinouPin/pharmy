// Pharmy — pharmacist load test (Phase F8.5 Part 13).
//
// Pre-requisite: a pre-seeded set of APPROVED pharmacists in the test
// DB, with phones matching `${TEST_PHONE_PREFIX}2NNN` and the shared
// password from helpers.js. The seeding step is a one-off; see
// k6/README.md for the seed script.
//
// Usage:
//   BASE_URL=https://staging.pharmy.example.com \
//     TEST_PHONE_PREFIX=09910 \
//     k6 run k6/pharmacist-flow.js

import http from "k6/http";
import { pharmacistFlow, STAGE_TARGETS, COMMON_THRESHOLDS } from "./lib/helpers.js";

export const options = {
  scenarios: {
    pharmacist_ramp: {
      executor: "ramping-vus",
      stages: STAGE_TARGETS.map((target) => ({ target, duration: "60s" })),
      gracefulRampDown: "30s",
      exec: "pharmacistFlow",
    },
  },
  thresholds: COMMON_THRESHOLDS,
};

export { pharmacistFlow };
export default function () {
  pharmacistFlow();
}
