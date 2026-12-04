"""Public application configuration consumed by the frontend."""

from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.api.deps import DbSession
from app.core.config import APP_NAME, APP_VERSION, get_settings
from app.services.settings_service import get_public_settings

router = APIRouter(prefix="/config", tags=["Configuration"])


class PublicConfig(BaseModel):
    app_name: str
    version: str
    environment: str
    show_demo_credentials: bool
    settings: dict[str, Any] = Field(
        description="Public runtime settings (feature flags, behaviour mode), keyed by setting key.",
        examples=[{"features.sql_practice_enabled": True, "behaviour.mode": "normal"}],
    )


@router.get("/public", response_model=PublicConfig, summary="Public feature flags and app information")
def public_config(db: DbSession) -> PublicConfig:
    """No authentication required. The UI uses this to decide which sections to show.

    Values come from the `application_settings` table, so changing a flag (via the
    admin UI, the CLI, MCP or SQL) is visible here immediately.
    """
    settings = get_settings()
    return PublicConfig(
        app_name=APP_NAME,
        version=APP_VERSION,
        environment=settings.environment,
        show_demo_credentials=settings.show_demo_credentials,
        settings=get_public_settings(db),
    )
