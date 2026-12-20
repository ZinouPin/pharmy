"""Migration-head readiness check tests (Phase 14 O7).

Proves the H4 fix: the readiness probe reads the expected head DYNAMICALLY
from the Alembic ScriptDirectory, so adding a new migration file does NOT
require editing a hardcoded constant. Before the fix, the check used
HEADS_EXPECTED — a hand-maintained set that could silently drift.
"""
import os


def test_expected_head_matches_script_directory():
    """The expected head must equal what Alembic actually reports as head."""
    from app.services.health_service import _expected_heads
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    cfg = Config()
    cfg.set_main_option("script_location", os.path.join(here, "alembic"))
    sd = ScriptDirectory.from_config(cfg)
    alembic_heads = sd.get_heads()

    assert _expected_heads() == set(alembic_heads), (
        f"health head {_expected_heads()} != alembic head {set(alembic_heads)} "
        "— the check is not reading the script directory dynamically"
    )


def test_no_hardcoded_head_constant():
    """There must be no hardcoded revision constant anywhere in app/models.

    Phase 14 (O7) deleted app/models/base_check.py and its HEADS_EXPECTED set.
    If any 12-char hex revision literal re-appears in a code module, that's a
    smell the constant is back.
    """
    import os
    import re
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    models_dir = os.path.join(here, "app", "models")
    hits = []
    if os.path.isdir(models_dir):
        for fn in os.listdir(models_dir):
            if not fn.endswith(".py"):
                continue
            content = open(os.path.join(models_dir, fn)).read()
            for m in re.findall(r'"[0-9a-f]{12}"', content):
                hits.append((fn, m))
    assert not hits, f"hardcoded revision(s) found in app/models: {hits}"
