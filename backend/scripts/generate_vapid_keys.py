"""Generate a VAPID keypair for Web Push (operator tool, run once).

Prints base64url (no padding) VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY lines to
copy into `.env` / `.env.production`. The private key is printed ONLY here —
never commit the output, never expose it to the frontend.

Usage:
    python scripts/generate_vapid_keys.py
"""

import os
import sys

# Allow `python scripts/generate_vapid_keys.py` from the backend directory.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from app.core.webpush import _b64url_encode


def main() -> None:
    private_key = ec.generate_private_key(ec.SECP256R1())
    private_value = private_key.private_numbers().private_value
    private_raw = private_value.to_bytes(32, "big")
    public_raw = private_key.public_key().public_bytes(
        serialization.Encoding.X962,
        serialization.PublicFormat.UncompressedPoint,
    )
    print(f"VAPID_PUBLIC_KEY={_b64url_encode(public_raw)}")
    print(f"VAPID_PRIVATE_KEY={_b64url_encode(private_raw)}")
    print("VAPID_SUBJECT=mailto:admin@example.com")


if __name__ == "__main__":
    main()
