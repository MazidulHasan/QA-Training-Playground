"""Request and response models of the Behaviour Controller API."""

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

Delay = Annotated[int, Field(ge=0, le=60000, description="Milliseconds (0-60000)")]
Rate = Annotated[int, Field(ge=0, le=100, description="Percentage of requests (0-100)")]


class SlowConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    global_delay_ms: Delay = 0
    api_delay_ms: Delay = 0
    db_delay_ms: Delay = 0
    endpoint_delays: dict[str, Delay] = Field(
        default_factory=dict,
        description='Extra delay per API path prefix, e.g. `{"/api/v1/products": 3000}`.',
    )


class ChaosConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    failure_rate: Rate = 0
    timeout_rate: Rate = 0
    timeout_ms: Annotated[int, Field(ge=100, le=120000)] = 10000
    endpoint_failures: dict[str, Rate] = Field(
        default_factory=dict,
        description="Failure percentage per API path prefix; overrides `failure_rate` for that path.",
    )
    fail_after_processing: bool = Field(
        False, description="Process the request (side effects happen), then answer 500 anyway."
    )
    seed: int | None = Field(None, description="Makes the failure sequence repeatable.")


class BrokenConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    defects: list[str] = Field(default_factory=list, examples=[["cart_tax_miscalculated"]])


class PersonaConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool = True
    performance_glitch_delay_ms: Annotated[int, Field(ge=0, le=30000)] = 3000


class ProfileOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")
    delay_ms: Delay | None = Field(None, description="`slow` profile: API delay (default 1500).")
    failure_rate: Rate | None = Field(None, description="`unstable` profile: failure rate (default 20).")


class DefectOut(BaseModel):
    key: str
    layer: Literal["api", "ui"]
    title: str
    symptom: str


class PersonaBehaviourOut(BaseModel):
    persona: str
    layer: str
    summary: str


class BehaviourOverview(BaseModel):
    mode: str = Field(description="normal, slow, unstable, broken, clean or custom")
    profiles: list[str]
    slow: SlowConfig
    chaos: ChaosConfig
    broken: BrokenConfig
    personas: PersonaConfig
    defects_catalog: list[DefectOut]
    persona_behaviours: list[PersonaBehaviourOut]
    database_reset_allowed: bool


class BehaviourEvent(BaseModel):
    at: str
    kind: str = Field(description="slow, chaos, defect or persona")
    label: str
    request_id: str | None
    method: str | None
    path: str | None
    details: dict[str, Any]


class DatabaseResetRequest(BaseModel):
    confirm: Literal["RESET"] = Field(description='Must be exactly "RESET".')


class DatabaseResetResult(BaseModel):
    message: str
    counts: dict[str, int]
