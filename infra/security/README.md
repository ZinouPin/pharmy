# Pharmy — Security Audit Tooling (Phase F9 Part 11)

## Quick audit

```bash
python infra/security/audit.py
```

Scans the codebase for common issues:
- Hardcoded secrets (JWT, passwords, API keys) in source
- `DEBUG=true` / `print()` left in production code
- Unsafe `eval()` / `exec()` / `pickle.loads()`
- SQL injection patterns (f-strings in queries)
- Missing `raise_for_status()` after HTTP calls
- Weak TLS configurations
- Hardcoded CORS origins

## When to run

- Before every production deploy
- After merging any dependency-upgrade PR
- Weekly as part of the security rotation

## Output

SARIF format (for GitHub Advanced Security) and plain-text summary.
Results land in `infra/security/reports/`.
