# Pharmy — Benchmarks (Phase F9 Part 9)

Repeatable one-shot benchmarks for key system operations. Each script emits
JSON results so they can be compared across builds.

## Prerequisites

- Python 3.11+ with `httpx` installed (`pip install httpx`)
- A running instance (local dev, staging, or prod)
- `BASE_URL` env var (default `http://localhost:8000`)

## Scripts

| Script | What it measures |
|---|---|
| `bench_auth.py` | `POST /auth/login` latency (cold + warm) |
| `bench_requests.py` | `POST /requests` creation + `GET /requests/active` list |
| `bench_image.py` | Upload a prescription image + fetch it back |

## Usage

```bash
# All three against a local stack
python infra/benchmarks/bench_auth.py

# Point at staging
BASE_URL=https://staging.pharmy.example.com python infra/benchmarks/bench_auth.py

# Run with 50 iterations (default 100)
ITERATIONS=50 python infra/benchmarks/bench_auth.py
```

Results are printed as JSON lines to stdout and written to
`results/bench-<script>-<timestamp>.json`.
