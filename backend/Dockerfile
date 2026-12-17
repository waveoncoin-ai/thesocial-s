FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY alembic.ini .
COPY alembic alembic
COPY app app
CMD ["sh", "-c", "python -c 'from app.config import settings; settings.validate()' && alembic upgrade head && python -m app.seed && exec uvicorn app.main:app --host 0.0.0.0 --port \"${PORT:-8000}\" --ws-max-size 4096"]
