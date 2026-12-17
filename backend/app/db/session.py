
from collections.abc import AsyncGenerator
import app.models
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.core.config import DATABASE_URL


# Create asynchronous database engine
engine = create_async_engine(
    DATABASE_URL,
    echo=False,
    hide_parameters=True,
    pool_pre_ping=True,
)


# Create asynchronous session factory
AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


# Database dependency for FastAPI
async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session
