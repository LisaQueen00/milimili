from uuid import uuid4
import asyncio
from datetime import datetime, timedelta, timezone

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from app.core.dependencies import refresh_session_on_activity
from app.db.session import AsyncSessionLocal, engine
from app.models.session import Session
from app.models.user import User
from app.services.session_service import create_session


app = FastAPI()


@app.post("/test-activity")
async def test_activity(
    _: None = Depends(refresh_session_on_activity),
):
    return {"message": "Activity accepted"}


async def prepare_session():
    async with AsyncSessionLocal() as db:
        user = await db.scalar(
            select(User).where(User.username == "administrator")
        )
        assert user is not None

        token, login_session = await create_session(
            installation_id=uuid4(),
            db=db,
            user_id=user.id,
            client_type="web",
            device_name="Activity HTTP Test",
        )

        # 模拟两小时前的最后活动时间
        login_session.last_active_at = (
            datetime.now(timezone.utc) - timedelta(hours=2)
        )

        await db.commit()
        return token, login_session.id


async def inspect_session(session_id):
    async with AsyncSessionLocal() as db:
        return await db.get(Session, session_id)


async def cleanup_session(session_id):
    async with AsyncSessionLocal() as db:
        await db.execute(
            delete(Session).where(Session.id == session_id)
        )
        await db.commit()


def main():
    token, session_id = asyncio.run(prepare_session())

    try:
        with TestClient(app) as client:
            response = client.post(
                "/test-activity",
                headers={
                    "Cookie": f"milimili_session={token}",
                },
            )

            print("Activity status:", response.status_code)
            print(
                "Cookie refreshed:",
                "milimili_session="
                in response.headers.get("set-cookie", ""),
            )

            session = asyncio.run(inspect_session(session_id))

            remaining_days = (
                session.expires_at - datetime.now(timezone.utc)
            ).total_seconds() / 86400

            print(
                "Database expiry refreshed:",
                89 < remaining_days <= 90,
            )

            # 立即重复请求，不应该再次续期
            response = client.post(
                "/test-activity",
                headers={
                    "Cookie": f"milimili_session={token}",
                },
            )

            print(
                "Immediate repeat skipped:",
                "milimili_session="
                not in response.headers.get("set-cookie", ""),
            )
    finally:
        asyncio.run(cleanup_session(session_id))
        asyncio.run(engine.dispose())
        print("Test session cleaned up.")


if __name__ == "__main__":
    main()