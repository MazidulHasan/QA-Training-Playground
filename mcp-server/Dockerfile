FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

COPY requirements.txt requirements-dev.txt ./
# Dev requirements (pytest, ruff) are included by default so `make test-mcp` can run inside the
# container. The production overlay (docker-compose.prod.yml) builds with INSTALL_DEV=false.
ARG INSTALL_DEV=true
RUN if [ "$INSTALL_DEV" = "true" ]; then pip install -r requirements-dev.txt;     else pip install -r requirements.txt; fi

COPY . .

RUN useradd --system --uid 10002 --no-create-home mcpuser
USER mcpuser

EXPOSE 8765
CMD ["python", "-m", "qa_mcp", "--transport", "http"]
