"""Benchmark auth login latency (Phase F9 Part 9).

Measures P50/P95/P99 for POST /auth/login against a running stack.
"""
import json
import os
import statistics
import time
from datetime import datetime, timezone

import httpx

BASE_URL = os.environ.get("BASE_URL", "http://localhost:8000")
ITERATIONS = int(os.environ.get("ITERATIONS", "100"))
RESULTS_DIR = os.environ.get("RESULTS_DIR", "results")

PHONE = os.environ.get("BENCH_PHONE", "0990000999")
PASSWORD = os.environ.get("BENCH_PASSWORD", "admin123!")


def main():
    os.makedirs(RESULTS_DIR, exist_ok=True)
    latencies: list[float] = []

    client = httpx.Client(base_url=BASE_URL, timeout=30.0)

    # Warmup: 5 iterations to let connection pool settle
    for _ in range(5):
        try:
            client.post(
                "/api/auth/login",
                json={"phone": PHONE, "password": PASSWORD},
            )
        except Exception:
            pass

    for i in range(ITERATIONS):
        start = time.perf_counter()
        try:
            resp = client.post(
                "/api/auth/login",
                json={"phone": PHONE, "password": PASSWORD},
            )
            elapsed = (time.perf_counter() - start) * 1000
            latencies.append(elapsed)
            if resp.status_code != 200:
                print(f"WARN: iteration {i} returned {resp.status_code}")
        except Exception as exc:
            print(f"ERROR: iteration {i} failed: {exc}")

    client.close()

    if not latencies:
        print("ERROR: no successful requests")
        return

    latencies.sort()
    p50 = latencies[len(latencies) // 2]
    p95 = latencies[int(len(latencies) * 0.95)]
    p99 = latencies[int(len(latencies) * 0.99)]
    avg = statistics.mean(latencies)
    result = {
        "benchmark": "auth_login",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "base_url": BASE_URL,
        "iterations": len(latencies),
        "p50_ms": round(p50, 2),
        "p95_ms": round(p95, 2),
        "p99_ms": round(p99, 2),
        "avg_ms": round(avg, 2),
        "min_ms": round(latencies[0], 2),
        "max_ms": round(latencies[-1], 2),
    }
    print(json.dumps(result, indent=2))

    out_path = os.path.join(
        RESULTS_DIR,
        f"bench-auth-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S')}.json",
    )
    with open(out_path, "w") as f:
        json.dump(result, f, indent=2)
    print(f"Wrote {out_path}")


if __name__ == "__main__":
    main()
