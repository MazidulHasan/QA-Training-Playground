FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

COPY requirements.txt requirements-dev.txt ./
# Dev requirements are included so `make test-backend` can run inside the container.
RUN pip install -r requirements-dev.txt

COPY . .

RUN useradd --system --uid 10001 --no-create-home appuser \
    && chmod +x scripts/entrypoint.sh
USER appuser

EXPOSE 8000
ENTRYPOINT ["scripts/entrypoint.sh"]
