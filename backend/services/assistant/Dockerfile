FROM ghcr.io/astral-sh/uv:0.11.7 AS uv

FROM python:3.13.13-slim-bookworm

COPY --from=uv /uv /usr/local/bin/uv
ENV UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_PYTHON_DOWNLOADS=never \
    UV_NO_CACHE=1 \
    PATH="/opt/venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev \
    && groupadd --system assistant \
    && useradd --system --gid assistant assistant

COPY src ./src
COPY alembic.ini ./
COPY migrations ./migrations

USER assistant
EXPOSE 8000
# A reply outlives its connection, so open streams must not hold up a restart.
CMD ["uvicorn", "assistant.app:create_app", "--factory", "--app-dir", "src", "--host", "0.0.0.0", "--port", "8000", "--timeout-graceful-shutdown", "5"]
