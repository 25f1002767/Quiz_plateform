# GenZ Quiz setup - part 1 of 8. Save as part1.ps1 in the folder where genz-quiz should be created.
# Run: powershell -ExecutionPolicy Bypass -File .\part1.ps1
$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot 'genz-quiz'
$utf8 = New-Object System.Text.UTF8Encoding $false
function W([string]$p, [string]$c) {
  $f = Join-Path $root $p
  New-Item -ItemType Directory -Force -Path (Split-Path $f) | Out-Null
  [IO.File]::WriteAllText($f, ($c -replace "`r`n", "`n") + "`n", $utf8)
  Write-Host "  wrote $p"
}

W '.env.example' @'
# Copy to .env (same folder as docker-compose.yml) and fill in every value.
POSTGRES_PASSWORD=change-me-long-random
# At least 32 random characters
JWT_SECRET=change-me-to-at-least-32-random-characters
ADMIN_USERNAME=admin
ADMIN_PASSWORD=change-me
# The address people open in the browser
PUBLIC_URL=http://localhost:8080
HTTP_PORT=8080
'@

W '.gitignore' @'
.env
*.db
__pycache__/
.pytest_cache/
.venv/
node_modules/
dist/
'@

W 'README.md' @'
# GenZ - Romeo & Juliet | Live Estimation Quiz

Margazhi Technicals, IIT Madras. Participants guess a percentage or a number from a survey.
The closer the guess, the more points, using a formula the organiser configures.

## Roles

- **Organiser** (`/admin`): create quizzes and questions, set the scoring formula, run the live quiz
  (open lobby, start, pause, resume, close, reveal, next, end), show or hide the leaderboard, export CSV.
- **Participant** (`/join/<ROOM>`): join solo or as a duo team, answer once per question before the server deadline.
  A rejoin code restores the session on another device.
- **Display screen** (`/display/<ROOM>`): read-only view for a projector or screen share.

## Stack

FastAPI + python-socketio + SQLAlchemy (async) + Alembic + PostgreSQL. React + Vite + Tailwind frontend served by nginx.
The server owns every deadline; clients only display a countdown corrected for clock offset.

## Run it (Docker)

```
cp .env.example .env      # Windows: copy .env.example .env, then edit every value
docker compose up --build
```

Open http://localhost:8080/admin and sign in with `ADMIN_USERNAME` / `ADMIN_PASSWORD` from `.env`.

## Local development without Docker

```
cd backend
python -m venv .venv && .venv/Scripts/activate     # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
copy .env.example .env                             # set DATABASE_URL, ADMIN_PASSWORD
alembic upgrade head
uvicorn app.main:asgi_app --reload --port 8000

cd ../frontend
npm install
npm run dev            # http://localhost:5173, proxies /api and /socket.io to :8000
```

For a quick try without Postgres, set `DATABASE_URL=sqlite+aiosqlite:///./dev.db` (requires `pip install aiosqlite`, included in requirements-dev.txt).

## More

- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): Docker, Render, any VPS, event-day checklist
- [docs/TESTING.md](docs/TESTING.md): unit tests and the end-to-end smoke test
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): state machine, timer, scoring, realtime events
'@

W 'backend/.dockerignore' @'
.env
.venv
__pycache__
*.pyc
.pytest_cache
tests
*.db
'@

W 'backend/.env.example' @'
# Copy to backend/.env for local development (uvicorn without Docker).
ENVIRONMENT=development
DATABASE_URL=postgresql+asyncpg://quiz:quiz@localhost:5432/quiz
# At least 32 random characters. Generate: python -c "import secrets; print(secrets.token_urlsafe(48))"
JWT_SECRET=
ADMIN_USERNAME=admin
ADMIN_PASSWORD=
CORS_ORIGINS=http://localhost:5173
SUBMISSION_GRACE_MS=300
LOG_LEVEL=INFO
# Optional, only for running more than one backend instance
REDIS_URL=
'@

W 'backend/Dockerfile' @'
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY . .
RUN useradd --create-home --uid 10001 app && chown -R app /app
USER app

EXPOSE 8000
# Run migrations, then serve. Keep ONE worker: the question timer runs in-process.
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:asgi_app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
'@

W 'backend/alembic.ini' @'
[alembic]
script_location = alembic
prepend_sys_path = .
# The URL comes from DATABASE_URL (see alembic/env.py).

[loggers]
keys = root,sqlalchemy,alembic

[handlers]
keys = console

[formatters]
keys = generic

[logger_root]
level = WARN
handlers = console

[logger_sqlalchemy]
level = WARN
handlers =
qualname = sqlalchemy.engine

[logger_alembic]
level = INFO
handlers =
qualname = alembic

[handler_console]
class = StreamHandler
args = (sys.stderr,)
level = NOTSET
formatter = generic

[formatter_generic]
format = %(levelname)-5.5s [%(name)s] %(message)s
'@

W 'backend/alembic/env.py' @'
import asyncio
from logging.config import fileConfig

from alembic import context
from sqlalchemy.ext.asyncio import create_async_engine

from app import models  # noqa: F401  (registers tables)
from app.config import get_settings
from app.db import Base

config = context.config
if config.config_file_name:
    fileConfig(config.config_file_name)
target_metadata = Base.metadata


def run_offline() -> None:
    context.configure(url=get_settings().database_url, target_metadata=target_metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()


def _do_run(connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata,
                      render_as_batch=connection.dialect.name == "sqlite")
    with context.begin_transaction():
        context.run_migrations()


async def run_online() -> None:
    engine = create_async_engine(get_settings().database_url)
    async with engine.connect() as conn:
        await conn.run_sync(_do_run)
    await engine.dispose()


if context.is_offline_mode():
    run_offline()
else:
    asyncio.run(run_online())
'@

W 'backend/alembic/script.py.mako' @'
"""${message}

Revision ID: ${up_revision}
Revises: ${down_revision | comma,n}
Create Date: ${create_date}
"""
from alembic import op
import sqlalchemy as sa
${imports if imports else ""}

revision = ${repr(up_revision)}
down_revision = ${repr(down_revision)}
branch_labels = ${repr(branch_labels)}
depends_on = ${repr(depends_on)}


def upgrade() -> None:
    ${upgrades if upgrades else "pass"}


def downgrade() -> None:
    ${downgrades if downgrades else "pass"}
'@

W 'backend/alembic/versions/0001_initial.py' @'
"""initial schema

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-14
"""
import sqlalchemy as sa
from alembic import op

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None

TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "admins",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("username", sa.String(64), nullable=False, unique=True),
        sa.Column("password_hash", sa.String(255), nullable=False),
        sa.Column("created_at", TS, nullable=False),
    )
    op.create_table(
        "quizzes",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("room_code", sa.String(12), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("scoring", sa.JSON, nullable=False),
        sa.Column("default_timer_seconds", sa.Integer, nullable=False),
        sa.Column("auto_reveal", sa.Boolean, nullable=False),
        sa.Column("leaderboard_visible", sa.Boolean, nullable=False),
        sa.Column("current_question_id", sa.Integer, nullable=True),
        sa.Column("question_state", sa.String(16), nullable=False),
        sa.Column("question_started_at", TS, nullable=True),
        sa.Column("question_deadline", TS, nullable=True),
        sa.Column("remaining_ms", sa.Integer, nullable=True),
        sa.Column("created_at", TS, nullable=False),
        sa.Column("updated_at", TS, nullable=False),
    )
    op.create_index("ix_quizzes_room_code", "quizzes", ["room_code"], unique=True)
    op.create_table(
        "questions",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("quiz_id", sa.Integer, sa.ForeignKey("quizzes.id", ondelete="CASCADE"), nullable=False),
        sa.Column("position", sa.Integer, nullable=False),
        sa.Column("text", sa.Text, nullable=False),
        sa.Column("answer_type", sa.String(16), nullable=False),
        sa.Column("correct_value", sa.Float, nullable=False),
        sa.Column("min_value", sa.Float, nullable=True),
        sa.Column("max_value", sa.Float, nullable=True),
        sa.Column("unit", sa.String(32), nullable=True),
        sa.Column("source", sa.String(300), nullable=True),
        sa.Column("timer_seconds", sa.Integer, nullable=True),
        sa.Column("max_points", sa.Float, nullable=False),
        sa.Column("opened_at", TS, nullable=True),
        sa.Column("closed_at", TS, nullable=True),
        sa.Column("revealed_at", TS, nullable=True),
    )
    op.create_index("ix_questions_quiz_position", "questions", ["quiz_id", "position"])
    op.create_table(
        "participants",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("quiz_id", sa.Integer, sa.ForeignKey("quizzes.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(60), nullable=False),
        sa.Column("name_key", sa.String(60), nullable=False),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("members", sa.JSON, nullable=False),
        sa.Column("rejoin_code", sa.String(12), nullable=False),
        sa.Column("joined_at", TS, nullable=False),
        sa.Column("last_seen_at", TS, nullable=True),
        sa.UniqueConstraint("quiz_id", "name_key", name="uq_participant_quiz_name"),
    )
    op.create_index("ix_participants_quiz_id", "participants", ["quiz_id"])
    op.create_table(
        "submissions",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("quiz_id", sa.Integer, sa.ForeignKey("quizzes.id", ondelete="CASCADE"), nullable=False),
        sa.Column("question_id", sa.Integer, sa.ForeignKey("questions.id", ondelete="CASCADE"), nullable=False),
        sa.Column("participant_id", sa.Integer, sa.ForeignKey("participants.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("value", sa.Float, nullable=False),
        sa.Column("submitted_at", TS, nullable=False),
        sa.Column("abs_error", sa.Float, nullable=True),
        sa.Column("points", sa.Float, nullable=True),
        sa.Column("rank", sa.Integer, nullable=True),
        sa.Column("bullseye", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.UniqueConstraint("participant_id", "question_id", name="uq_submission_once"),
    )
    op.create_index("ix_submissions_quiz_question", "submissions", ["quiz_id", "question_id"])


def downgrade() -> None:
    op.drop_table("submissions")
    op.drop_table("participants")
    op.drop_table("questions")
    op.drop_table("quizzes")
    op.drop_table("admins")
'@

W 'backend/app/__init__.py' @'

'@

W 'backend/app/clock.py' @'
"""Single source of server time (monkeypatched in tests)."""
from datetime import datetime, timezone


def now() -> datetime:
    return datetime.now(timezone.utc)


def as_utc(dt: datetime | None) -> datetime | None:
    """SQLite drops tzinfo; normalise everything to aware UTC."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def iso(dt: datetime | None) -> str | None:
    dt = as_utc(dt)
    return dt.isoformat() if dt else None
'@

W 'backend/app/config.py' @'
from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: str = "development"  # development | production | test
    database_url: str = "postgresql+asyncpg://quiz:quiz@localhost:5432/quiz"
    jwt_secret: str = ""
    admin_token_hours: int = 12
    participant_token_hours: int = 24

    # Bootstrap admin, created on startup if it does not exist. Never commit real values.
    admin_username: str | None = None
    admin_password: str | None = None

    cors_origins: str = "http://localhost:5173"
    submission_grace_ms: int = 300  # network latency allowance after the official deadline
    ticker_interval_ms: int = 250
    max_participants_per_quiz: int = 1000

    log_level: str = "INFO"
    redis_url: str | None = None

    @field_validator("database_url")
    @classmethod
    def _normalise_db_url(cls, v: str) -> str:
        # Many hosts hand out postgres:// or postgresql:// URLs.
        if v.startswith("postgres://"):
            v = "postgresql://" + v[len("postgres://"):]
        if v.startswith("postgresql://"):
            v = "postgresql+asyncpg://" + v[len("postgresql://"):]
        return v

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    def validate_for_runtime(self) -> None:
        if self.environment == "production":
            if len(self.jwt_secret) < 32:
                raise RuntimeError("JWT_SECRET must be at least 32 random characters in production")
            if "*" in self.cors_origin_list:
                raise RuntimeError("CORS_ORIGINS must list explicit origins in production")

    @property
    def effective_jwt_secret(self) -> str:
        if self.jwt_secret:
            return self.jwt_secret
        if self.environment == "production":
            raise RuntimeError("JWT_SECRET is required")
        return "dev-only-insecure-secret-change-me-0123456789"


@lru_cache
def get_settings() -> Settings:
    return Settings()
'@

W 'backend/app/db.py' @'
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from .config import get_settings


class Base(DeclarativeBase):
    pass


_engine = None
_factory = None


def get_engine():
    global _engine
    if _engine is None:
        url = get_settings().database_url
        kwargs = {} if url.startswith("sqlite") else {"pool_size": 10, "max_overflow": 20, "pool_pre_ping": True}
        _engine = create_async_engine(url, **kwargs)
        if url.startswith("sqlite"):
            from sqlalchemy import event

            @event.listens_for(_engine.sync_engine, "connect")
            def _fk_on(dbapi_conn, _):  # SQLite ignores ON DELETE CASCADE without this
                cur = dbapi_conn.cursor()
                cur.execute("PRAGMA foreign_keys=ON")
                cur.close()
    return _engine


def session_factory() -> async_sessionmaker[AsyncSession]:
    global _factory
    if _factory is None:
        _factory = async_sessionmaker(get_engine(), expire_on_commit=False)
    return _factory


async def get_session():
    async with session_factory()() as session:
        yield session


async def reset_engine() -> None:
    global _engine, _factory
    if _engine is not None:
        await _engine.dispose()
    _engine, _factory = None, None
'@

Write-Host "Part 1 of 8 done."
