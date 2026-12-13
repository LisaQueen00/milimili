import asyncio
import uuid

from sqlalchemy import delete, func, select

from app.db.session import AsyncSessionLocal, engine
from app.models import Conversation, User
from app.services.conversation_service import (
    get_or_create_direct_conversation,
)


async def create_test_users():
    prefix = f"test_{uuid.uuid4().hex[:12]}"

    async with AsyncSessionLocal() as db:
        user_a = User(
            username=f"{prefix}_a",
            display_name="Concurrency A",
            password_hash="unused",
            role="member",
            status="active",
        )

        user_b = User(
            username=f"{prefix}_b",
            display_name="Concurrency B",
            password_hash="unused",
            role="member",
            status="active",
        )

        db.add_all([user_a, user_b])
        await db.commit()

        return user_a.id, user_b.id


async def open_direct_conversation(sender_id, target_id):
    async with AsyncSessionLocal() as db:
        conversation = await get_or_create_direct_conversation(
            db,
            sender_id,
            target_id,
        )

        conversation_id = conversation.id
        await db.commit()

        return conversation_id


async def cleanup(user_a_id, user_b_id):
    user_1_id, user_2_id = sorted([user_a_id, user_b_id])

    async with AsyncSessionLocal() as db:
        # Deleting the conversation cascades to memberships
        await db.execute(
            delete(Conversation).where(
                Conversation.type == "direct",
                Conversation.direct_user_1_id == user_1_id,
                Conversation.direct_user_2_id == user_2_id,
            )
        )

        await db.execute(
            delete(User).where(
                User.id.in_([user_a_id, user_b_id])
            )
        )

        await db.commit()


async def main():
    user_a_id = None
    user_b_id = None

    try:
        user_a_id, user_b_id = await create_test_users()
        print("[PASS] Temporary users created")

        # Start two independent database transactions
        results = await asyncio.gather(
            open_direct_conversation(user_a_id, user_b_id),
            open_direct_conversation(user_b_id, user_a_id),
        )

        assert results[0] == results[1]
        print("[PASS] Both requests returned the same conversation")

        async with AsyncSessionLocal() as db:
            user_1_id, user_2_id = sorted([
                user_a_id,
                user_b_id,
            ])

            count = await db.scalar(
                select(func.count())
                .select_from(Conversation)
                .where(
                    Conversation.type == "direct",
                    Conversation.direct_user_1_id == user_1_id,
                    Conversation.direct_user_2_id == user_2_id,
                )
            )

            assert count == 1
            print("[PASS] Exactly one conversation exists")

    finally:
        try:
            if user_a_id is not None and user_b_id is not None:
                await cleanup(user_a_id, user_b_id)
                print("[INFO] Temporary data cleaned up")
        finally:
            await engine.dispose()

    print("[SUCCESS] Concurrent conversation test passed")


if __name__ == "__main__":
    asyncio.run(main())