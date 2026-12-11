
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