"""Engine and session factory for the application (owner) database role."""

from collections.abc import Iterator
from functools import lru_cache

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings


@lru_cache
def get_engine() -> Engine:
    settings = get_settings()
    return create_engine(
        settings.database_url,
        pool_pre_ping=True,
        pool_size=10,
        max_overflow=10,
        connect_args={"application_name": "qa-playground-backend"},
    )


@lru_cache
def get_session_factory() -> sessionmaker[Session]:
    return sessionmaker(bind=get_engine(), autoflush=False, expire_on_commit=False)


def get_db() -> Iterator[Session]:
    """FastAPI dependency: one session per request, always closed."""
    session = get_session_factory()()
    try:
        yield session
    finally:
        session.close()


@lru_cache
def get_practice_engine() -> Engine:
    """Engine for the restricted SQL Practice role, on the same database as the application.

    Small pool: SQL Practice is interactive, and the role has a CONNECTION LIMIT.
    A request that cannot get a connection within ``pool_timeout`` fails fast.
    """
    settings = get_settings()
    url = settings.database_url.set(
        username=settings.sql_practice_db_user,
        password=settings.sql_practice_db_password.get_secret_value(),
    )
    return create_engine(
        url,
        pool_pre_ping=True,
        pool_size=3,
        max_overflow=5,
        pool_timeout=5,
        connect_args={"application_name": "qa-playground-sql-practice"},
    )
