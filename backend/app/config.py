"""Environment configuration. Real providers only: Deepgram (speech) and OpenAI (understanding)."""

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", env_file_encoding="utf-8", extra="ignore")

    # CODA-style prefix so a generic DATABASE_URL exported by another project is ignored.
    database_url: str = Field(
        default=f"sqlite+aiosqlite:///{(BACKEND_DIR / 'baronote.db').as_posix()}",
        validation_alias="BARONOTE_DATABASE_URL",
    )
    upload_dir: Path = BACKEND_DIR / "uploads"
    cors_origins: list[str] = [
        "http://localhost:3000",
        "https://jh2deity-collab.github.io",  # phone app on GitHub Pages
        "https://localhost",  # phone app inside the Android (Capacitor) WebView
    ]
    # Any localhost / 127.0.0.1 port is allowed in dev, so http://127.0.0.1:3000 works too.
    cors_origin_regex: str = r"https?://(localhost|127\.0\.0\.1)(:\d+)?"

    deepgram_api_key: str | None = None
    deepgram_model: str = "nova-3"
    stt_language: str = "ko"

    openai_api_key: str | None = None
    openai_model: str = "gpt-4o-mini"

    @property
    def deepgram_ready(self) -> bool:
        return bool(self.deepgram_api_key)

    @property
    def openai_ready(self) -> bool:
        return bool(self.openai_api_key)


@lru_cache
def get_settings() -> Settings:
    return Settings()
