"""Test setup. Environment is set before `app` is imported so every run uses a throwaway database.

Provider keys are set to dummy values so the "not configured" guards pass. No test reaches the network:
each test replaces the Deepgram / OpenAI call it exercises with a fake (see fakes.py).
"""

import os
import tempfile
from pathlib import Path

_TMP = Path(tempfile.mkdtemp(prefix="baronote-test-"))
os.environ["BARONOTE_DATABASE_URL"] = f"sqlite+aiosqlite:///{(_TMP / 'test.db').as_posix()}"
os.environ["UPLOAD_DIR"] = str(_TMP / "uploads")
os.environ["DEEPGRAM_API_KEY"] = "test-deepgram-key"
os.environ["OPENAI_API_KEY"] = "test-openai-key"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c
