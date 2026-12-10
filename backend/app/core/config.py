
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
