"""Public application configuration consumed by the frontend."""

from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.api.deps import DbSession
from app.core.config import APP_NAME, APP_VERSION, get_settings
from app.services import behaviour_service
from app.services.settings_service import get_public_settings

router = APIRouter(prefix="/config", tags=["Configuration"])


class PublicBehaviour(BaseModel):
    mode: str = Field(examples=["normal"])
    ui_defects: list[str] = Field(
        description="Broken-mode defects the web app applies (only `ui` defects are listed).",
        examples=[["ui_cart_badge_stale"]],
    )
    personas_enabled: bool = Field(
        description="False in the clean profile: personas behave like standard_user."
    )


class PublicConfig(BaseModel):
    app_name: str
    version: str
    environment: str
    show_demo_credentials: bool
    settings: dict[str, Any] = Field(
        description="Public runtime settings (feature flags, behaviour mode), keyed by setting key.",
        examples=[{"features.sql_practice_enabled": True, "behaviour.mode": "normal"}],
    )
    behaviour: PublicBehaviour


@router.get("/public", response_model=PublicConfig, summary="Public feature flags and app information")
def public_config(db: DbSession) -> PublicConfig:
    """No authentication required. The UI uses this to decide which sections to show.

    Values come from the `application_settings` table, so changing a flag (via the
    admin UI, the CLI, MCP or SQL) is visible here immediately.
    """
    settings = get_settings()
    state = behaviour_service.load_state(db)
    return PublicConfig(
        app_name=APP_NAME,
        version=APP_VERSION,
        environment=settings.environment,
        show_demo_credentials=settings.show_demo_credentials,
        settings=get_public_settings(db),
        behaviour=PublicBehaviour(
            mode=state.mode, ui_defects=state.ui_defects, personas_enabled=state.personas_enabled
        ),
    )
