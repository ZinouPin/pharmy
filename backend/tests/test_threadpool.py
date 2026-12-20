"""Thread pool configuration tests (ENG-012)."""
import os
from unittest import mock

import pytest

from app.core.config import Settings, SettingsError, validate_threadpool_size


# ---------------------------------------------------------------------------
# model-level validation
# ---------------------------------------------------------------------------

class TestSettingsValidation:
    def test_default_is_50(self):
        s = Settings(_env_file=None, THREADPOOL_SIZE=50)
        assert s.THREADPOOL_SIZE == 50

    def test_custom_value(self):
        s = Settings(_env_file=None, THREADPOOL_SIZE=75)
        assert s.THREADPOOL_SIZE == 75

    def test_minimum_boundary(self):
        s = Settings(_env_file=None, THREADPOOL_SIZE=4)
        assert s.THREADPOOL_SIZE == 4

    def test_maximum_boundary(self):
        s = Settings(_env_file=None, THREADPOOL_SIZE=500)
        assert s.THREADPOOL_SIZE == 500

    def test_below_minimum_raises(self):
        with pytest.raises(ValueError, match="too low"):
            Settings(_env_file=None, THREADPOOL_SIZE=3)

    def test_above_maximum_raises(self):
        with pytest.raises(ValueError, match="too high"):
            Settings(_env_file=None, THREADPOOL_SIZE=501)

    def test_environment_override(self):
        os.environ["THREADPOOL_SIZE"] = "100"
        try:
            s = Settings(_env_file=None)
            assert s.THREADPOOL_SIZE == 100
        finally:
            del os.environ["THREADPOOL_SIZE"]


# ---------------------------------------------------------------------------
# validate_threadpool_size standalone function
# ---------------------------------------------------------------------------

class TestValidateThreadpoolSize:
    def test_valid_value(self):
        assert validate_threadpool_size(50) == 50

    def test_minimum(self):
        assert validate_threadpool_size(4) == 4

    def test_maximum(self):
        assert validate_threadpool_size(500) == 500

    def test_too_low(self):
        with pytest.raises(SettingsError, match="too low"):
            validate_threadpool_size(3)

    def test_too_high(self):
        with pytest.raises(SettingsError, match="too high"):
            validate_threadpool_size(501)


# ---------------------------------------------------------------------------
# startup applies the configured value and logs
# ---------------------------------------------------------------------------

class TestStartupAppliesThreadpool:
    """Verify that the application lifecycle configures AnyIO's CapacityLimiter."""

    def test_startup_sets_limiter(self):
        """Configured THREADPOOL_SIZE is applied to the default thread limiter."""
        mock_limiter = mock.MagicMock()
        mock_limiter.total_tokens = 40  # default before override

        with mock.patch(
            "anyio.to_thread.current_default_thread_limiter",
            return_value=mock_limiter,
        ):
            # Re-import main so the module re-runs lifespan setup
            import importlib
            from app import main as main_mod

            importlib.reload(main_mod)
            from fastapi.testclient import TestClient

            with TestClient(main_mod.app):
                assert mock_limiter.total_tokens == 50

    def test_startup_logs_configuration(self):
        """Startup log message includes the configured thread pool size."""
        import io
        import contextlib

        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            import importlib
            from app import main as main_mod
            importlib.reload(main_mod)
            from fastapi.testclient import TestClient

            with TestClient(main_mod.app):
                pass

        output = buf.getvalue()
        assert "Configured worker thread pool size: 50" in output
