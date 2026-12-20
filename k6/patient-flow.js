// Pharmy — patient load test (Phase F8.5 Part 13).
//
// Stages (configurable via STAGE_TARGETS env var):
//   100  →  500  →  1000  →  5000  →  10000  concurrent patients
// Each stage holds for 60s. Total wall time ≈ 6 minutes at the default
// target list.
//
// Usage:
//   BASE_URL=https://staging.pharmy.example.com \
//     TEST_PHONE_PREFIX=09910 \
//     k6 run k6/patient-flow.js
//
//   # quick smoke (1 stage, low VU):
//   STAGE_TARGETS=50 k6 run --duration 30s k6/patient-flow.js

import http from "k6/http";
import { patientFlow, STAGE_TARGETS, COMMON_THRESHOLDS } from "./lib/helpers.js";

export const options = {
  scenarios: {
    patient_ramp: {
      executor: "ramping-vus",
      stages: STAGE_TARGETS.map((target) => ({ target, duration: "60s" })),
      gracefulRampDown: "30s",
      exec: "patientFlow",
    },
  },
  thresholds: COMMON_THRESHOLDS,
};

export { patientFlow };
export default function () {
  patientFlow();
}
