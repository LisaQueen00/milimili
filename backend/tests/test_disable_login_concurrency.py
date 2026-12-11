import asyncio
import secrets

from sqlalchemy import delete, func, select

from app.db.session import AsyncSessionLocal, engine
from app.models.session import Session
from app.models.user import User
from app.services.user_service import create_member, disable_user


async def main():
    username = f"test_{secrets.token_hex(6)}"
    user_id = None

    disable_locked = asyncio.Event()
    allow_disable_commit = asyncio.Event()
    login_started = asyncio.Event()

    tasks = []

    try:
        # 创建临时用户
        async with AsyncSessionLocal() as db:
            user = await create_member(
                db=db,
                username=username,
                display_name="Reverse Concurrency Test",
                password=secrets.token_urlsafe(24),
            )
            user_id = user.id
            await db.commit()

        # 事务 A：禁用账户，暂时不提交
        async def disable_transaction():
            async with AsyncSessionLocal() as db:
                await disable_user(db, user_id)

                disable_locked.set()
                await allow_disable_commit.wait()

                await db.commit()

        # 事务 B：模拟登录的最终状态检查
        async def login_transaction():
            await disable_locked.wait()

            async with AsyncSessionLocal() as db:
                # 先读取一次，模拟密码验证前读取的 User
                user = await db.scalar(
                    select(User).where(User.id == user_id)
                )
                assert user.status == "active"

                authenticated_hash = user.password_hash

                login_started.set()

                # 使用生产代码相同的锁和刷新策略
                locked_user = await db.scalar(
                    select(User)
                    .where(User.id == user_id)
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )

                allowed = (
                    locked_user is not None
                    and locked_user.status == "active"
                    and locked_user.password_hash == authenticated_hash
                )

                await db.rollback()
                return allowed

        disable_task = asyncio.create_task(disable_transaction())
        login_task = asyncio.create_task(login_transaction())
        tasks = [disable_task, login_task]

        await asyncio.wait_for(disable_locked.wait(), timeout=10)
        print("Disable acquired user lock: True")

        await asyncio.wait_for(login_started.wait(), timeout=10)

        # 禁用事务未提交之前，登录必须等待
        try:
            await asyncio.wait_for(
                asyncio.shield(login_task),
                timeout=0.3,
            )
            blocked = False
        except asyncio.TimeoutError:
            blocked = True

        print("Login blocked by disable:", blocked)
        assert blocked

        # 允许禁用事务提交
        allow_disable_commit.set()

        await asyncio.wait_for(disable_task, timeout=10)
        allowed = await asyncio.wait_for(login_task, timeout=10)

        print("Login rejected after disable:", not allowed)

        async with AsyncSessionLocal() as db:
            user = await db.get(User, user_id)

            session_count = await db.scalar(
                select(func.count())
                .select_from(Session)
                .where(Session.user_id == user_id)
            )

            print("User disabled:", user.status == "disabled")
            print("No session created:", session_count == 0)

            assert not allowed
            assert user.status == "disabled"
            assert session_count == 0

        print("Reverse concurrency test passed.")

    finally:
        allow_disable_commit.set()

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