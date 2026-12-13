import asyncio
import uuid

from sqlalchemy import select

from app.db.session import AsyncSessionLocal, engine
from app.models import ConversationMember, User
from app.services.conversation_service import (
    ConversationUserUnavailableError,
    create_group_conversation,
)


async def main():
    try:
        async with AsyncSessionLocal() as db:
            try:
                prefix = f"test_{uuid.uuid4().hex[:12]}"

                creator = User(
                    username=f"{prefix}_creator",
                    display_name="Group Creator",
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

                db.add_all([creator, disabled_user])
                await db.flush()

                print("[PASS] Temporary users created")

                # 1. Create a group
                group = await create_group_conversation(
                    db,
                    creator.id,
                    "  Family Chat  ",
                )

                assert group.type == "group"
                assert group.name == "Family Chat"
                assert group.created_by == creator.id
                assert group.status == "active"
                assert group.direct_user_1_id is None
                assert group.direct_user_2_id is None

                print("[PASS] Group created with correct fields")

                # 2. Creator automatically becomes a member
                members = await db.scalars(
                    select(ConversationMember.user_id).where(
                        ConversationMember.conversation_id == group.id
                    )
                )

                assert list(members.all()) == [creator.id]

                print("[PASS] Creator membership verified")

                # 3. Reject invalid group names
                for invalid_name in ["", "   ", "x" * 129]:
                    try:
                        await create_group_conversation(
                            db,
                            creator.id,
                            invalid_name,
                        )
                    except ValueError:
                        pass
                    else:
                        raise AssertionError(
                            "Invalid group name was accepted"
                        )

                print("[PASS] Invalid group names rejected")

                # 4. Reject disabled creator
                try:
                    await create_group_conversation(
                        db,
                        disabled_user.id,
                        "Invalid Group",
                    )
                except ConversationUserUnavailableError:
                    print("[PASS] Disabled creator rejected")
                else:
                    raise AssertionError(
                        "Disabled creator was accepted"
                    )

                # 5. Reject nonexistent creator
                try:
                    await create_group_conversation(
                        db,
                        uuid.uuid4(),
                        "Invalid Group",
                    )
                except ConversationUserUnavailableError:
                    print("[PASS] Nonexistent creator rejected")
                else:
                    raise AssertionError(
                        "Nonexistent creator was accepted"
                    )

            finally:
                await db.rollback()
                print("[INFO] Test transaction rolled back")

    finally:
        await engine.dispose()

    print("[SUCCESS] All group creation tests passed")


if __name__ == "__main__":
    asyncio.run(main())