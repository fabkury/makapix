from __future__ import annotations

import os
from functools import lru_cache
from typing import Generator
from urllib.parse import quote_plus

from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker


def get_database_url() -> str:
    """Get the database URL for API operations (uses API worker user)."""
    # Allow override for tests
    test_url = os.getenv("TEST_DATABASE_URL")
    if test_url:
        return test_url

    # Construct from components using API worker credentials
    api_user = os.getenv("DB_API_WORKER_USER")
    api_pass = os.getenv("DB_API_WORKER_PASSWORD")
    db_name = os.getenv("DB_DATABASE")
    db_host = os.getenv("DB_HOST", "db")
    db_port = os.getenv("DB_PORT", "5432")

    if api_user and api_pass and db_name:
        # URL-encode the password in case it contains special characters
        encoded_pass = quote_plus(api_pass)
        return f"postgresql+psycopg://{api_user}:{encoded_pass}@{db_host}:{db_port}/{db_name}"

    raise RuntimeError(
        "DB_API_WORKER_USER, DB_API_WORKER_PASSWORD, and DB_DATABASE must all be set."
    )


DATABASE_URL = get_database_url()


class Base(DeclarativeBase):
    """Base class for SQLAlchemy models."""


engine = create_engine(
    DATABASE_URL,
    future=True,
    echo=os.getenv("LOG_LEVEL", "INFO").upper() == "DEBUG",
    pool_pre_ping=True,
    # Connection pool settings for production (1K-10K MAU)
    pool_size=10,  # Base connections kept open per worker
    max_overflow=20,  # Extra connections under load (total max: 30 per worker)
    pool_timeout=20,  # Wait up to 20s for a connection before timeout
    pool_recycle=1800,  # Recycle connections after 30 minutes to prevent stale connections
)

# Session.info key: when true, reserved accounts and their rows are visible to
# this session's SELECTs (see app/reserved.py, which owns the filter).
SEE_RESERVED_KEY = "see_reserved"


class ReservedAwareSession(Session):
    """Session whose ``delete()`` cascades reach rows hidden by app/reserved.py.

    ORM delete cascades load the children through a SELECT. With the filter
    on, a reserved member's comments and reactions on a post would be left
    behind and the post's DELETE would fail on their foreign keys.
    """

    def delete(self, instance) -> None:
        state = inspect(instance)
        if state.persistent:
            # Collections loaded earlier may be missing the hidden rows.
            stale = [
                rel.key
                for rel in state.mapper.relationships
                if rel.cascade.delete and rel.key not in state.unloaded
            ]
            if stale:
                self.expire(instance, stale)
        previous = self.info.get(SEE_RESERVED_KEY, False)
        self.info[SEE_RESERVED_KEY] = True
        try:
            super().delete(instance)
        finally:
            self.info[SEE_RESERVED_KEY] = previous


SessionLocal = sessionmaker(
    bind=engine,
    class_=ReservedAwareSession,
    autoflush=False,
    autocommit=False,
    future=True,
)


@lru_cache(maxsize=1)
def get_engine():
    return engine


def get_session() -> Generator[Session, None, None]:
    session: Session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
