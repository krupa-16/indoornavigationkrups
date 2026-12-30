FROM node:24-bookworm-slim AS client
WORKDIR /ui
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM python:3.12-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HOME=/app/data
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 && rm -rf /var/lib/apt/lists/*
COPY requirements*.txt ./
ARG VISION=0
RUN pip install --no-cache-dir -r requirements.txt && if [ "$VISION" = 1 ]; then pip install --no-cache-dir -r requirements-vision.txt; fi
COPY app.py config.py ./
COPY modules modules
COPY assets assets
COPY --from=client /ui/dist web/dist
RUN useradd -u 10001 wayline && mkdir -p data models && chown -R wayline data models
USER wayline
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=8s CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/api/health')"
CMD ["python","-m","uvicorn","app:app","--host","0.0.0.0","--port","8000","--limit-concurrency","32"]
