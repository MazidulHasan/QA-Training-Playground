FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

COPY requirements.txt requirements-dev.txt ./
# Dev requirements are included so `make test-mcp` can run inside the container.
RUN pip install -r requirements-dev.txt

COPY . .

RUN useradd --system --uid 10002 --no-create-home mcpuser
USER mcpuser

EXPOSE 8765
CMD ["python", "-m", "qa_mcp", "--transport", "http"]
