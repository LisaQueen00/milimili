import asyncio
import uuid

from sqlalchemy import func, select

from app.db.session import AsyncSessionLocal, engine
from app.models import Conversation, ConversationMember, User
from app.services.conversation_service import (
    ConversationUserUnavailableError,
    SelfConversationError,
    get_or_create_direct_conversation,
)


async def main():
    try:
        async with AsyncSessionLocal() as db:
            try:
                prefix = f"test_{uuid.uuid4().hex[:12]}"

                # 1. Create temporary users
                user_a = User(
                    username=f"{prefix}_a",
                    display_name="Test User A",
                    password_hash="unused",
                    role="member",
                    status="active",
                )

                user_b = User(
                    username=f"{prefix}_b",
                    display_name="Test User B",
                    password_hash="unused",
                    role="member",
                    status="active",
                )

                disabled_user = User(
                    username=f"{prefix}_disabled",
                    display_name="Disabled User",
                    password_hash="unused",
                    role="member",
                    status="disabled",
                )

                db.add_all([user_a, user_b, disabled_user])
                await db.flush()

                print("[PASS] Temporary users created")

                # 2. A starts a conversation with B
                conversation = await get_or_create_direct_conversation(
                    db,
                    user_a.id,
                    user_b.id,
                )

                conversation_id = conversation.id

                assert conversation.type == "direct"
                assert conversation.created_by == user_a.id

                print("[PASS] Direct conversation created")

                # 3. A starts the same conversation again
                repeated = await get_or_create_direct_conversation(
                    db,
                    user_a.id,
                    user_b.id,
                )

                assert repeated.id == conversation_id

                print("[PASS] Repeated conversation reused")

                # 4. B starts a conversation with A
                reversed_conversation = (
                    await get_or_create_direct_conversation(
                        db,
                        user_b.id,
                        user_a.id,
                    )
                )

                assert reversed_conversation.id == conversation_id

                print("[PASS] Reversed conversation reused")

                # 5. Verify both memberships
                result = await db.scalars(
                    select(ConversationMember.user_id).where(
                        ConversationMember.conversation_id
                        == conversation_id
                    )
                )

                assert set(result.all()) == {
                    user_a.id,
                    user_b.id,
                }

                print("[PASS] Both memberships verified")

                # 6. Verify exactly one conversation exists
                count = await db.scalar(
                    select(func.count())
                    .select_from(Conversation)
                    .where(
                        Conversation.id == conversation_id,
                    )
                )

                assert count == 1

                print("[PASS] Conversation count verified")

                # 7. Reject self conversation
                try:
                    await get_or_create_direct_conversation(
                        db,
                        user_a.id,
                        user_a.id,
                    )
                except SelfConversationError:
                    print("[PASS] Self conversation rejected")
                else:
                    raise AssertionError(
                        "Self conversation should be rejected"
                    )

                # 8. Reject disabled user
                try:
                    await get_or_create_direct_conversation(
                        db,
                        user_a.id,
                        disabled_user.id,
                    )
                except ConversationUserUnavailableError:
                    print("[PASS] Disabled user rejected")
                else:
                    raise AssertionError(
                        "Disabled user should be rejected"
                    )

                # 9. Reject nonexistent user
                try:
                    await get_or_create_direct_conversation(
                        db,
                        user_a.id,
                        uuid.uuid4(),
                    )
                except ConversationUserUnavailableError:
                    print("[PASS] Nonexistent user rejected")
                else:
                    raise AssertionError(
                        "Nonexistent user should be rejected"
                    )

            finally:
                await db.rollback()
                print("[INFO] Test transaction rolled back")

    finally:
        await engine.dispose()

    print("[SUCCESS] All direct conversation service tests passed")


if __name__ == "__main__":
    asyncio.run(main())