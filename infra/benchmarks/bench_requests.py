"""Benchmark request creation + active list latency (Phase F9 Part 9)."""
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


def auth_token(client: httpx.Client) -> str:
    resp = client.post(
        "/api/auth/login",
        json={"phone": PHONE, "password": PASSWORD},
    )
    resp.raise_for_status()
    return resp.json()["access_token"]


def main():
    os.makedirs(RESULTS_DIR, exist_ok=True)
    create_latencies: list[float] = []
    list_latencies: list[float] = []

    client = httpx.Client(base_url=BASE_URL, timeout=30.0)
    token = auth_token(client)
    headers = {"Authorization": f"Bearer {token}"}

    for i in range(ITERATIONS):
        start = time.perf_counter()
        try:
            resp = client.post(
                "/api/requests/",
                data={"description": f"bench-{i}", "with_chifa": "false"},
                headers=headers,
            )
            elapsed = (time.perf_counter() - start) * 1000
            create_latencies.append(elapsed)
        except Exception as exc:
            print(f"ERROR: create iteration {i} failed: {exc}")

        start = time.perf_counter()
        try:
            resp = client.get("/api/requests/active", headers=headers)
            elapsed = (time.perf_counter() - start) * 1000
            list_latencies.append(elapsed)
        except Exception as exc:
            print(f"ERROR: list iteration {i} failed: {exc}")

    client.close()

    def stats(values, label):
        if not values:
            return {f"{label}_p50_ms": None}
        values.sort()
        return {
            f"{label}_p50_ms": round(values[len(values) // 2], 2),
            f"{label}_p95_ms": round(values[int(len(values) * 0.95)], 2),
            f"{label}_p99_ms": round(values[int(len(values) * 0.99)], 2),
            f"{label}_avg_ms": round(statistics.mean(values), 2),
            f"{label}_count": len(values),
        }

    result = {
        "benchmark": "requests",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "base_url": BASE_URL,
        **stats(create_latencies, "create"),
        **stats(list_latencies, "list"),
    }
    print(json.dumps(result, indent=2))

    out_path = os.path.join(
        RESULTS_DIR,
        f"bench-requests-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S')}.json",
    )
    with open(out_path, "w") as f:
        json.dump(result, f, indent=2)
    print(f"Wrote {out_path}")


if __name__ == "__main__":
    main()
