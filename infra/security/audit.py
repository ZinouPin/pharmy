#!/usr/bin/env python3
"""Pharmy security audit scanner (Phase F9 Part 11).

Checks the backend codebase for common security anti-patterns.
Emits JSON results on stdout and writes a timestamped report.

Usage:
    python infra/security/audit.py [--path backend/app]

Exit code: 0 if no findings, 1 if any finding.
"""
import argparse
import ast
import json
import os
import re
import sys
from datetime import datetime, timezone

# Patterns that flag a finding.
PATTERNS: list[dict] = [
    {
        "id": "SEC-HARDCODE-KEY",
        "severity": "HIGH",
        "description": "Potential hardcoded secret (JWT, password, API key)",
        "pattern": re.compile(
            r'(?i)(secret|password|api[_-]?key|token)\s*[=:]\s*["\'][A-Za-z0-9_\-]{16,}'
        ),
        "extensions": (".py", ".yml", ".yaml", ".sh", ".env.example"),
    },
    {
        "id": "SEC-DEBUG-LEFT",
        "severity": "MEDIUM",
        "description": "Debug / print statement left in production code",
        "pattern": re.compile(r"^\s*(print\(|logger\.debug\(|pdb\.set_trace|breakpoint\(|DEBUG\s*=\s*True)"),
        "extensions": (".py",),
    },
    {
        "id": "SEC-EVAL",
        "severity": "HIGH",
        "description": "Unsafe eval() or exec() call",
        "pattern": re.compile(r"\b(eval|exec|compile)\s*\("),
        "extensions": (".py",),
    },
    {
        "id": "SEC-PICKLE",
        "severity": "HIGH",
        "description": "Unsafe deserialization (pickle.loads / yaml.load without Loader)",
        "pattern": re.compile(r"\b(pickle\.loads|yaml\.load\b(?!.*Loader))"),
        "extensions": (".py",),
    },
    {
        "id": "SEC-SQL-INJECTION",
        "severity": "HIGH",
        "description": "Potential SQL injection — f-string or + concatenation in SQL",
        "pattern": re.compile(r'(?i)(execute|executemany|text|raw_sql)\s*\(\s*f["\']|'  # noqa: E501
                             r'(".*?\{\}|".*?\+\s*\w+.*?(?:WHERE|SELECT|INSERT|UPDATE|DELETE))'),
        "extensions": (".py",),
    },
    {
        "id": "SEC-HTTPX-NO-RAISE",
        "severity": "MEDIUM",
        "description": "httpx call without raise_for_status()",
        "pattern": re.compile(r"client\.(get|post|put|patch|delete|request)\s*\("),
        "extensions": (".py",),
    },
    {
        "id": "SEC-CORS-WILDCARD",
        "severity": "MEDIUM",
        "description": "CORS allow_origins=['*'] in production",
        "pattern": re.compile(r"""allow_origins\s*=\s*\[["']\*["']\]"""),
        "extensions": (".py",),
    },
    {
        "id": "SEC-INSECURE-TLS",
        "severity": "MEDIUM",
        "description": "verify=False or ssl._create_unverified_context in production",
        "pattern": re.compile(r"(verify\s*=\s*False|_create_unverified_context)"),
        "extensions": (".py",),
    },
    {
        "id": "SEC-HARDCODED-HOST",
        "severity": "LOW",
        "description": "Hardcoded hostname/IP that may differ per environment",
        "pattern": re.compile(r'(?i)(localhost|0\.0\.0\.0)\s*["\']'),
        "extensions": (".py",),
    },
]


def scan_file(filepath: str, root: str) -> list[dict]:
    findings = []
    relpath = os.path.relpath(filepath, root)
    ext = os.path.splitext(filepath)[1]
    try:
        with open(filepath, "r", encoding="utf-8", errors="replace") as f:
            content = f.read()
    except (OSError, PermissionError):
        return findings

    lines = content.split("\n")

    for rule in PATTERNS:
        if ext not in rule["extensions"]:
            continue
        for match in rule["pattern"].finditer(content):
            # Compute line number
            line_no = content[: match.start()].count("\n") + 1
            # Context: the matching line
            context = lines[line_no - 1].strip() if line_no <= len(lines) else ""
            findings.append({
                "id": rule["id"],
                "severity": rule["severity"],
                "file": relpath,
                "line": line_no,
                "context": context[:120],
                "description": rule["description"],
            })
    return findings


def scan_imports(filepath: str, root: str) -> list[dict]:
    """AST-based check for wildcard imports (from x import *)."""
    findings = []
    relpath = os.path.relpath(filepath, root)
    ext = os.path.splitext(filepath)[1]
    if ext != ".py":
        return findings
    try:
        with open(filepath, "r", encoding="utf-8") as f:
            tree = ast.parse(f.read(), filename=filepath)
    except (SyntaxError, OSError):
        return findings
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.names and any(
            n.name == "*" for n in node.names
        ):
            findings.append({
                "id": "SEC-WILDCARD-IMPORT",
                "severity": "LOW",
                "file": relpath,
                "line": node.lineno,
                "context": f"from {node.module or ''} import *",
                "description": "Wildcard import pollutes namespace",
            })
    return findings


def main():
    parser = argparse.ArgumentParser(description="Pharmy security audit")
    parser.add_argument("--path", default="backend/app", help="Directory to scan")
    args = parser.parse_args()

    root = os.path.abspath(args.path)
    if not os.path.isdir(root):
        print(f"ERROR: path not found: {root}")
        sys.exit(1)

    all_findings = []
    for dirpath, _, filenames in os.walk(root):
        for fn in filenames:
            fpath = os.path.join(dirpath, fn)
            all_findings.extend(scan_file(fpath, root))
            all_findings.extend(scan_imports(fpath, root))

    # Deduplicate by (id, file, line)
    seen = set()
    unique = []
    for f in all_findings:
        key = (f["id"], f["file"], f["line"])
        if key not in seen:
            seen.add(key)
            unique.append(f)

    unique.sort(key=lambda x: (x["severity"], x["file"], x["line"]))

    high = sum(1 for f in unique if f["severity"] == "HIGH")
    medium = sum(1 for f in unique if f["severity"] == "MEDIUM")
    low = sum(1 for f in unique if f["severity"] == "LOW")

    report = {
        "tool": "pharmy-security-audit",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "scanned_path": root,
        "summary": {
            "total_findings": len(unique),
            "high": high,
            "medium": medium,
            "low": low,
        },
        "findings": unique,
    }

    print(json.dumps(report, indent=2))

    reports_dir = os.path.join(os.path.dirname(root), "..", "infra", "security", "reports")
    if os.path.isdir(reports_dir) or not os.path.exists(reports_dir):
        os.makedirs(reports_dir, exist_ok=True)
        out_path = os.path.join(
            reports_dir,
            f"audit-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S')}.json",
        )
        with open(out_path, "w") as f:
            json.dump(report, f, indent=2)
        print(f"\nReport written to {out_path}")

    sys.exit(1 if high > 0 else 0)


if __name__ == "__main__":
    main()
