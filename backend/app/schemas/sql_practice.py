"""SQL Practice request and response schemas."""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.common import ORMModel
from app.services.sql_guard import MAX_SQL_LENGTH


class SqlPracticeStatus(BaseModel):
    enabled: bool = Field(description="False when the feature flag is off or ENVIRONMENT=production")
    read_only: bool = Field(description="Only read statements are allowed (`sql_practice.read_only`)")
    max_rows: int = Field(examples=[500])
    timeout_ms: int = Field(examples=[5000])
    max_sql_length: int = Field(examples=[MAX_SQL_LENGTH])
    database_role: str = Field(examples=["qa_sql_practice"], description="Restricted role the SQL runs as")
    allowed_statements: list[str]


class ExecuteRequest(BaseModel):
    sql: str = Field(
        min_length=1,
        max_length=MAX_SQL_LENGTH,
        examples=["SELECT sku, name, price FROM products WHERE price < 20 ORDER BY price"],
    )
    mode: Literal["commit", "rollback"] = Field(
        "commit",
        description=(
            "`rollback` runs a write statement and then undoes it (dry run). Reads are never committed."
        ),
    )
    confirm_full_table_write: bool = Field(
        False, description="Required to run an UPDATE or DELETE without a WHERE clause"
    )


class ResultColumn(BaseModel):
    name: str = Field(examples=["price"])
    type: str = Field(examples=["numeric"], description="PostgreSQL type name")


class ExecuteResult(BaseModel):
    status: Literal["success"]
    statement_type: str = Field(examples=["SELECT"])
    is_write: bool
    columns: list[ResultColumn]
    rows: list[list[Any]] = Field(
        description="One array per row, in column order. NUMERIC values are strings to keep precision; "
        "timestamps are ISO 8601 strings.",
        examples=[[["ACC-005", "Sticker Pack", "0.00"]]],
    )
    row_count: int = Field(description="Rows returned in `rows`")
    truncated: bool = Field(description="True when the result had more than `max_rows` rows")
    rows_affected: int | None = Field(description="Rows inserted, updated or deleted (write statements)")
    committed: bool
    mode: Literal["commit", "rollback"]
    duration_ms: float
    message: str = Field(examples=["12 row(s) returned."])
    history_id: int


class HistoryEntry(ORMModel):
    id: int
    sql: str
    statement_type: str | None
    status: Literal["success", "error", "rejected"]
    rows_returned: int | None
    rows_affected: int | None
    duration_ms: float | None
    committed: bool
    error_code: str | None
    error_message: str | None
    created_at: datetime


class ClearHistoryResult(BaseModel):
    deleted: int


class ColumnInfo(BaseModel):
    name: str
    data_type: str = Field(examples=["character varying(50)"])
    nullable: bool
    default: str | None
    comment: str | None
    is_primary_key: bool
    references: dict[str, str] | None = Field(
        description="Target of a single-column foreign key", examples=[{"table": "users", "column": "id"}]
    )


class ForeignKeyInfo(BaseModel):
    name: str = Field(examples=["fk_orders_user_id_users"])
    table: str
    columns: list[str]
    references_table: str
    references_columns: list[str]
    on_delete: str = Field(examples=["RESTRICT"])


class ReferenceInfo(BaseModel):
    name: str
    table: str
    columns: list[str]


class NamedColumns(BaseModel):
    name: str
    columns: list[str]


class CheckInfo(BaseModel):
    name: str
    definition: str


class IndexInfo(BaseModel):
    name: str
    is_unique: bool
    is_primary: bool
    definition: str


class TableInfo(BaseModel):
    name: str
    comment: str | None
    row_count: int
    privileges: list[str] = Field(
        description="What the SQL Practice role may do", examples=[["SELECT", "INSERT", "UPDATE", "DELETE"]]
    )
    read_only: bool
    columns: list[ColumnInfo]
    primary_key: list[str]
    foreign_keys: list[ForeignKeyInfo]
    referenced_by: list[ReferenceInfo]
    unique_constraints: list[NamedColumns]
    check_constraints: list[CheckInfo]
    indexes: list[IndexInfo]


class SchemaInfo(BaseModel):
    tables: list[TableInfo]
    relationships: list[ForeignKeyInfo]


class ExerciseOut(BaseModel):
    slug: str = Field(examples=["products-per-category"])
    title: str
    topic: str = Field(examples=["GROUP BY"])
    difficulty: Literal["beginner", "intermediate", "advanced"]
    description: str = Field(description="Markdown-style text (backticks and **bold**)")
    hint: str
    solution: str
    check: Literal["result", "change"] = Field(
        description=(
            "`result`: compares your rows with the solution's; `change`: verifies the data after your write"
        )
    )
    ordered: bool = Field(description="Row order matters for this exercise")


class ExerciseCheckRequest(BaseModel):
    sql: str = Field(min_length=1, max_length=MAX_SQL_LENGTH)


class ExerciseCheckResult(BaseModel):
    slug: str
    passed: bool
    message: str
    expected_rows: int | None
    actual_rows: int | None
    rows_affected: int | None = None
    duration_ms: float
