"""Application configuration, loaded from environment variables.

Every setting can be overridden with an environment variable of the same name
in upper case (for example ``ACCESS_TOKEN_EXPIRE_MINUTES=5``).
"""

from functools import lru_cache
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict
from sqlalchemy.engine import URL, make_url

Environment = Literal["local", "training", "test", "production"]

APP_NAME = "QA Automation Training Playground"
APP_VERSION = "1.0.0"
API_V1_PREFIX = "/api/v1"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=None, extra="ignore", case_sensitive=False)

    environment: Environment = "local"
    log_level: str = "INFO"

    # --- Database -----------------------------------------------------------
    postgres_host: str = "postgres"
    postgres_port: int = 5432
    postgres_db: str = "qa_playground"
    app_db_user: str = "qa_app"
    app_db_password: SecretStr = SecretStr("")
    sql_practice_db_user: str = "qa_sql_practice"
    sql_practice_db_password: SecretStr = SecretStr("")
    readonly_db_user: str = "qa_readonly"
    # Optional full URL override for the application connection (used by tests).
    database_url_override: str | None = Field(default=None, alias="DATABASE_URL")

    # --- Authentication -----------------------------------------------------
    jwt_secret_key: SecretStr
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = Field(default=30, ge=1, le=24 * 60)
    refresh_token_expire_days: int = Field(default=7, ge=1, le=90)
    bcrypt_rounds: int = Field(default=12, ge=4, le=15)

    # --- Demo accounts ------------------------------------------------------
    demo_user_password: SecretStr
    admin_password: SecretStr
    show_demo_credentials: bool = True

    # --- Training controls --------------------------------------------------
    allow_destructive_operations: bool = False
    seed_on_startup: bool = True
    cors_origins: Annotated[list[str], NoDecode] = Field(default_factory=list)

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value

    @model_validator(mode="after")
    def _validate_secrets(self) -> "Settings":
        if len(self.jwt_secret_key.get_secret_value()) < 32:
            raise ValueError("JWT_SECRET_KEY must be at least 32 characters long")
        if self.environment == "production" and self.allow_destructive_operations:
            raise ValueError("ALLOW_DESTRUCTIVE_OPERATIONS must be false when ENVIRONMENT=production")
        return self

    @property
    def database_url(self) -> URL:
        """SQLAlchemy URL for the application (owner) role."""
        if self.database_url_override:
            return make_url(self.database_url_override)
        return URL.create(
            drivername="postgresql+psycopg",
            username=self.app_db_user,
            password=self.app_db_password.get_secret_value(),
            host=self.postgres_host,
            port=self.postgres_port,
            database=self.postgres_db,
        )

    @property
    def destructive_operations_allowed(self) -> bool:
        return self.allow_destructive_operations and self.environment != "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]  # values come from the environment
