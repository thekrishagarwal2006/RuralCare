import os
from pathlib import Path
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEFAULT_DEV_JWT = "ruralcare_super_secret_jwt_key_2026_academic_project"
_BACKEND_DIR = Path(__file__).resolve().parents[2]
_DEFAULT_SQLITE_URL = f"sqlite:///{(_BACKEND_DIR / 'ruralcare.db').as_posix()}"


class Settings(BaseSettings):
    APP_NAME: str = "RuralCare API"
    ENVIRONMENT: str = os.getenv("ENVIRONMENT", "development")
    DEBUG: bool = os.getenv("DEBUG", "true").lower() == "true"

    # Database & Cache
    DATABASE_URL: str = os.getenv("DATABASE_URL", _DEFAULT_SQLITE_URL)
    REDIS_URL: str = os.getenv("REDIS_URL", "redis://localhost:6379/0")

    # JWT Security
    JWT_SECRET: str = os.getenv("JWT_SECRET", _DEFAULT_DEV_JWT)
    ALGORITHM: str = os.getenv("ALGORITHM", "HS256")
    ACCESS_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "480"))

    # CORS Origins (comma-separated in production, e.g. "https://app.ruralcare.in")
    CORS_ORIGINS: str = os.getenv(
        "CORS_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000,https://localhost:3000",
    )

    # Routing API (point to self-hosted OSRM container in production)
    OSRM_SERVER_URL: str = os.getenv("OSRM_SERVER_URL", "http://router.project-osrm.org")

    # Login Brute-Force Protection
    AUTH_RATE_LIMIT_ATTEMPTS: int = int(os.getenv("AUTH_RATE_LIMIT_ATTEMPTS", "15"))
    AUTH_RATE_LIMIT_WINDOW_SEC: int = int(os.getenv("AUTH_RATE_LIMIT_WINDOW_SEC", "60"))

    model_config = SettingsConfigDict(env_file=".env", extra="allow")

    @property
    def is_production(self) -> bool:
        return self.ENVIRONMENT.lower() in ("production", "prod")

    @property
    def cors_origins_list(self) -> List[str]:
        origins = [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]
        if not self.is_production and "*" not in origins:
            return origins
        return origins

    def validate_production_safety(self) -> None:
        if self.is_production:
            if not self.JWT_SECRET or self.JWT_SECRET == _DEFAULT_DEV_JWT or len(self.JWT_SECRET) < 32:
                raise RuntimeError(
                    "Unsafe JWT_SECRET in production environment. "
                    "Set a strong random JWT_SECRET (>=32 chars) in .env."
                )
            if self.DATABASE_URL.startswith("sqlite"):
                raise RuntimeError(
                    "SQLite is not allowed when ENVIRONMENT=production. "
                    "Configure PostgreSQL/PostGIS DATABASE_URL."
                )


settings = Settings()
