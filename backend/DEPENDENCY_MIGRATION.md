# Dependency Sustainability Plan (Phase 16 M5)

Status as of 2026-06-23. All pinned versions are **CVE-clean** (verified by
`pip-audit` in CI). This document is a forward-looking migration roadmap for
the three dependencies whose *maintenance status* (not current security) is a
long-term risk. **No automatic replacement** is performed — each swap is a
deliberate project decision with the effort/risk below.

## 1. `passlib 1.7.4` — UNMAINTAINED

**Current state.** Last release: October 2020. No maintainer activity. Emits
`DeprecationWarning` on Python 3.13+. The `bcrypt 4.0.1` pin exists *solely*
because passlib 1.7.4 breaks against bcrypt ≥ 4.1 (`__about__` removal,
pyca/bcrypt#684) and hard-fails against bcrypt 5.0 (pyca/bcrypt#1079).

**Used for.** `app/core/security.py` — `hash_password` / `verify_password`
via `CryptContext(schemes=["bcrypt"])`. A thin wrapper around bcrypt.

**Migration.** Drop passlib; call `bcrypt` directly. The surface is two
functions:

```python
import bcrypt
def hash_password(p: str) -> str:
    return bcrypt.hashpw(p.encode(), bcrypt.gensalt()).decode()
def verify_password(p: str, h: str) -> bool:
    try: return bcrypt.checkpw(p.encode(), h.encode())
    except ValueError: return False
```

**Effort.** ~30 minutes code + ~1 hour to add a migration test that verifies
existing password hashes (generated under passlib) still verify under raw
bcrypt (they will — both produce standard `$2b$` hashes). Unpin `bcrypt` to
the latest (5.x).

**Risk.** Low. bcrypt's `$2b$` hash format is portable; no DB migration. The
only behavioral change: passlib's `verify` raised on malformed hashes in some
cases — handle `ValueError` as above.

**Recommendation.** Do this **before** the next Python (3.13+) bump. Not
beta-blocking.

## 2. `python-jose 3.5.0` — UNMAINTAINED (last release)

**Current state.** 3.5.0 is the final release. No maintainer will patch the
next CVE. The two known CVEs (CVE-2024-33663 algorithm confusion,
CVE-2024-33664 JWE bomb) are **fixed in 3.4.0**, so the pinned 3.5.0 carries
no current vulnerability. The risk is purely forward-looking.

**Used for.** `app/core/security.py` — `jwt.encode` / `jwt.decode` for the
HS256 access token. A narrow usage: HS256 only, no JWE, no JWK rotation.

**Migration options (ranked):**
1. **`PyJWT` (recommended).** Simplest, actively maintained, covers the exact
   HS256 use case. Target ≥ 2.10.2 (fixes CVE-2025-45768). API swap is
   mechanical: `jose.jwt.encode` → `jwt.encode`, `decode` similar. ~1 hour.
2. **`joserfc` / Authlib.** Full JOSE parity (overkill for HS256-only). ~3
   hours. Only if future needs expand to RS256/JWE.

**Effort.** ~1–2 hours for PyJWT (the recommended path). The HS256-only usage
makes this low-risk: no key-format migration, no claim-shape change.

**Risk.** Low. JWT payloads are read/written by this app only; no third party
consumes them.

**Recommendation.** Schedule within the first 90 days of beta. Not
beta-blocking (no current CVE), but the unmaintained status is the single
highest forward-looking risk.

## 3. `bcrypt 4.0.1` — FORCED COMPAT-PIN

**Current state.** Pinned at 4.0.1 *only* because passlib 1.7.4 breaks on
newer bcrypt. No CVE at 4.0.1. Two majors behind current (5.x).

**Resolution.** Fully resolved by completing migration #1 (drop passlib).
Once passlib is gone, unpin bcrypt to latest. No standalone work.

## Sequencing

1. **Beta launch (now):** no change. All three are CVE-clean and pinned.
2. **Within 90 days of beta:** execute migration #1 (passlib→bcrypt direct),
   which unblocks #3 (bcrypt unpin).
3. **Within 90 days of beta:** execute migration #2 (python-jose→PyJWT).
4. **Ongoing:** weekly `pip-audit` cron (already wired) catches any new CVE
   at the pinned versions; the hash-pinned lock (Phase 16 M3) ensures
   reproducible rebuilds during any emergency bump.

## Risk Assessment Summary

| Package | Current CVE | Maintenance | Beta-blocking? | Action |
|---|---|---|---|---|
| passlib 1.7.4 | none | unmaintained (2020) | no | drop within 90d |
| python-jose 3.5.0 | none (fixed in 3.4.0) | unmaintained (last release) | no | swap to PyJWT within 90d |
| bcrypt 4.0.1 | none | pinned-for-passlib | no | unpin after passlib drop |

**Conclusion.** None of the three blocks beta launch. The combined migration
effort is ~half a day of engineering and should be scheduled as a single PR
within the first beta quarter to eliminate the unmaintained-dependency risk
before scaling.
