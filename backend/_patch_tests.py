"""One-off script: patch every backend test that posts to /requests or
/auth/register/pharmacist to add the new required `wilaya_codes` form
field. Idempotent: if the call already includes the field, no change.
"""
import re
from pathlib import Path

TESTS = Path("tests")

# files known to post to /requests or /auth/register/pharmacist
TARGET_FILES = [
    "test_medication_requests.py",
    "test_pharmacy_perk.py",
    "test_responses.py",
    "test_security.py",
    "test_upload_content_validation.py",
    "test_rbac.py",
    "test_auth.py",
]


def patch_request_calls(text: str) -> str:
    """Add ``wilaya_codes=["19"]`` to every FormData `data=` for /requests posts
    that don't already include it.
    """
    # Pattern: client.post(..., data={...}) where the URL ends with /requests
    # (no trailing slash issues) OR no path arg.
    # We only patch when the call is /requests or /auth/register/pharmacist.

    # Easier: regex against `data={...}` blocks adjacent to a request url.
    # Simpler still: a broad replace of any `data={...}` arg passed to
    # /requests and /auth/register/pharmacist calls.

    def add_wilaya(match: re.Match) -> str:
        block = match.group(0)
        if "wilaya_codes" in block:
            return block  # already patched
        return block[:-1] + ', "wilaya_codes": ["19"]}'

    # Match `data={...}` literal blocks (non-nested braces is good enough for tests).
    # To stay safe we just look for any `data={` with a closing `}` on the same line.
    return re.sub(r"data=\{[^{}\n]*\}", add_wilaya, text)


def patch_files_without_data(text: str) -> str:
    """For client.post("/requests", files=_png()) without a data= kwarg, add
    a default wilaya so the new required field is satisfied.
    """
    # Pattern: client.post("/requests", headers=..., files=_png())
    # followed by end-of-line. Insert data={"wilaya_codes": ["19"]} before the ).
    def add(match: re.Match) -> str:
        full = match.group(0)
        if "data=" in full:
            return full  # already has data — handled by other patcher
        if "wilaya_codes" in full:
            return full
        # Insert data={...} just before the closing )
        return full[:-1] + ', data={"wilaya_codes": ["19"]})'

    # Match client.post("/requests"...) calls without data= param
    pattern = r'client\.post\(\s*"/requests"[^)]*\)'
    return re.sub(pattern, add, text)


for fname in TARGET_FILES:
    p = TESTS / fname
    if not p.exists():
        continue
    original = p.read_text(encoding="utf-8")
    patched = patch_request_calls(original)
    patched = patch_files_without_data(patched)
    if patched != original:
        p.write_text(patched, encoding="utf-8")
        print(f"patched {fname}")
    else:
        print(f"no changes {fname}")
