from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    demo_mode: str = "replay"  # replay | live
    llm_base_url: str = "https://api.deepseek.com/v1"
    llm_api_key: str = ""
    llm_primary_model: str = "deepseek-chat"
    llm_fallback_model: str = "deepseek-reasoner"
    llm_timeout_seconds: float = 12.0
    run_max_tokens: int = 4000

    database_url: str = ""
    redis_url: str = ""

    sqlite_db_path: str = str(DATA_DIR / "relayflow.db")
    checkpoint_db_path: str = str(DATA_DIR / "checkpoints.db")

    langfuse_public_key: str = ""
    langfuse_secret_key: str = ""
    langfuse_host: str = "https://cloud.langfuse.com"

    @property
    def is_live_llm(self) -> bool:
        return self.demo_mode.lower() == "live" and bool(self.llm_api_key.strip())

    @property
    def langfuse_enabled(self) -> bool:
        return bool(self.langfuse_public_key.strip() and self.langfuse_secret_key.strip())


settings = Settings()
