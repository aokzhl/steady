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
    && groupadd --system focus \
    && useradd --system --gid focus focus

COPY src ./src
COPY alembic.ini ./
COPY migrations ./migrations

USER focus
EXPOSE 8000
CMD ["uvicorn", "focus.app:create_app", "--factory", "--app-dir", "src", "--host", "0.0.0.0", "--port", "8000"]
