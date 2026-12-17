
import os
from pathlib import Path

from dotenv import load_dotenv


# Backend 项目根目录
BACKEND_DIR = Path(__file__).resolve().parents[2]

# 加载 backend/.env
load_dotenv(BACKEND_DIR / ".env")


# Database configuration
DATABASE_URL = os.getenv("DATABASE_URL")

if not DATABASE_URL:
    raise RuntimeError(
        "DATABASE_URL is not configured. "
        "Please check backend/.env"
    )


# Allowed browser origins for state-changing requests
raw_origins = os.getenv("ALLOWED_ORIGINS", "")

ALLOWED_ORIGINS = frozenset(
    origin.strip().rstrip("/")
    for origin in raw_origins.split(",")
    if origin.strip()
)

if not ALLOWED_ORIGINS:
    raise RuntimeError(
        "ALLOWED_ORIGINS is not configured. "
        "Please check backend/.env"
    )

def positive(name: str, default: int) -> int:
    value = int(os.environ.get(name, default))
    if value <= 0:
        raise RuntimeError(f"Invalid {name}")
    return value


CHAT_KEY_FILE = os.getenv("CHAT_KEY_FILE", "")
NATS_URL = os.getenv("NATS_URL", "nats://127.0.0.1:4222")
NATS_TOKEN = os.getenv("NATS_TOKEN")
ALLOW_LOCAL_HTTP = os.getenv("ALLOW_LOCAL_HTTP") == "1"
OUTBOX_COUNT = positive("OUTBOX_COUNT", 50_000)
OUTBOX_BYTES = positive("OUTBOX_BYTES", 256 << 20)
TARGET_LIMIT = positive("TARGET_LIMIT", 2_000_000)
RETENTION_DAYS = positive("METADATA_DAYS", 37)
if RETENTION_DAYS < 37:
    raise RuntimeError("Metadata must outlive the retry window")
STREAM_COUNT = positive("STREAM_COUNT", 500_000)
STREAM_BYTES = positive("STREAM_BYTES", 1 << 30)
WATERMARK = positive("INBOUND_PERCENT", 70) / 100
if WATERMARK >= 1:
    raise RuntimeError("Reserve capacity for dispatch")
ACK_WAIT = positive("ACK_WAIT", 60)
DEDUP_WINDOW = positive("DEDUP_WINDOW", 600)
