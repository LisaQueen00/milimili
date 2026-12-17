from uuid import uuid4
import asyncio
import secrets

from sqlalchemy import delete, select

from app.db.session import AsyncSessionLocal, engine
from app.models.session import Session
from app.models.user import User
from app.services.session_service import (
    create_session,
    get_session_by_token,
)
from app.services.user_service import (
    create_member,
    disable_user,
)


async def main():
    username = f"test_{secrets.token_hex(6)}"
    user_id = None

    login_locked = asyncio.Event()
    allow_login_commit = asyncio.Event()
    disable_started = asyncio.Event()

    tasks = []

    try:
        # 创建临时测试账户
        async with AsyncSessionLocal() as db:
            user = await create_member(
                db=db,
                username=username,
                display_name="Concurrency Test",
                password=secrets.token_urlsafe(24),
            )
            user_id = user.id
            await db.commit()

        # 事务 A：模拟登录的最终确认与 Session 创建
        async def login_transaction():
            async with AsyncSessionLocal() as db:
                user = await db.scalar(
                    select(User)
                    .where(User.id == user_id)
                    .with_for_update()
                )

                assert user.status == "active"

                login_locked.set()
                await allow_login_commit.wait()

                token, _ = await create_session(
                    installation_id=uuid4(),
                    db=db,
                    user_id=user.id,
                    client_type="web",
                )

                await db.commit()
                return token

        # 事务 B：尝试禁用同一账户
        async def disable_transaction():
            await login_locked.wait()

            async with AsyncSessionLocal() as db:
                disable_started.set()

                await disable_user(db, user_id)
                await db.commit()

        login_task = asyncio.create_task(login_transaction())
        disable_task = asyncio.create_task(disable_transaction())
        tasks = [login_task, disable_task]

        await asyncio.wait_for(login_locked.wait(), timeout=10)
        print("Login acquired user lock: True")

        await asyncio.wait_for(disable_started.wait(), timeout=10)

        # 确认登录事务尚未提交时，禁用事务不能完成
        try:
            await asyncio.wait_for(
                asyncio.shield(disable_task),
                timeout=0.3,
            )
            blocked = False
        except asyncio.TimeoutError:
            blocked = True

        print("Disable blocked by login:", blocked)
        assert blocked

        # 允许登录提交并释放行锁
        allow_login_commit.set()

        token = await asyncio.wait_for(login_task, timeout=10)
        await asyncio.wait_for(disable_task, timeout=10)

        # 查询最终数据库状态
        async with AsyncSessionLocal() as db:
            user = await db.get(User, user_id)
            session = await db.scalar(
                select(Session).where(Session.user_id == user_id)
            )

            print("User disabled:", user.status == "disabled")
            print(
                "Created session revoked:",
                session.revoked_at is not None,
            )

            valid_session = await get_session_by_token(db, token)
            print("Token invalid:", valid_session is None)

            assert user.status == "disabled"
            assert session.revoked_at is not None
            assert valid_session is None

        print("Concurrency test passed.")

    finally:
        allow_login_commit.set()

        for task in tasks:
            if not task.done():
                task.cancel()

        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

        try:
            if user_id is not None:
                async with AsyncSessionLocal() as db:
                    await db.execute(
                        delete(Session).where(Session.user_id == user_id)
                    )
                    await db.execute(
                        delete(User).where(User.id == user_id)
                    )
                    await db.commit()

                print("Test data cleaned up.")
        finally:
            await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())