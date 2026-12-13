import asyncio
import uuid
from datetime import datetime, timezone

from app.db.session import AsyncSessionLocal, engine
from app.models import User
from app.services.conversation_service import (
    ConversationAccessDeniedError,
    add_group_member,
    create_group_conversation,
    get_accessible_conversation,
    get_or_create_direct_conversation,
    leave_group,
)


async def expect_denied(db, conversation_id, user_id):
    try:
        await get_accessible_conversation(
            db,
            conversation_id,
            user_id,
        )
    except ConversationAccessDeniedError:
        return

    raise AssertionError(
        "Conversation access should have been denied"
    )


async def main():
    try:
        async with AsyncSessionLocal() as db:
            try:
                prefix = f"test_{uuid.uuid4().hex[:12]}"

                def make_user(suffix):
                    return User(
                        username=f"{prefix}_{suffix}",
                        display_name=f"Test {suffix}",
                        password_hash="unused",
                        role="member",
                        status="active",
                    )

                alice = make_user("alice")
                bob = make_user("bob")
                charlie = make_user("charlie")

                db.add_all([alice, bob, charlie])
                await db.flush()

                print("[PASS] Temporary users created")

                # 1. Create direct conversation
                direct = await get_or_create_direct_conversation(
                    db,
                    alice.id,
                    bob.id,
                )

                # T01: Both participants can access
                for user in [alice, bob]:
                    accessible = await get_accessible_conversation(
                        db,
                        direct.id,
                        user.id,
                    )
                    assert accessible.id == direct.id

                print("[PASS] Direct participants can access")

                # T02: Outsider cannot access direct conversation
                await expect_denied(
                    db,
                    direct.id,
                    charlie.id,
                )

                print("[PASS] Direct outsider denied")

                # 2. Create group and add Bob
                group = await create_group_conversation(
                    db,
                    alice.id,
                    "Family Group",
                )

                await add_group_member(
                    db,
                    group.id,
                    alice.id,
                    bob.id,
                )

                # T03: Group members can access
                for user in [alice, bob]:
                    accessible = await get_accessible_conversation(
                        db,
                        group.id,
                        user.id,
                    )
                    assert accessible.id == group.id

                print("[PASS] Group members can access")

                # T04: Nonmember cannot access group
                await expect_denied(
                    db,
                    group.id,
                    charlie.id,
                )

                print("[PASS] Group nonmember denied")

                # T05: Leaving removes access
                await leave_group(
                    db,
                    group.id,
                    bob.id,
                )

                await expect_denied(
                    db,
                    group.id,
                    bob.id,
                )

                print("[PASS] Former group member denied")

                # T06: Disabled user cannot access direct
                bob.status = "disabled"
                await db.flush()

                await expect_denied(
                    db,
                    direct.id,
                    bob.id,
                )

                print("[PASS] Disabled user denied")

                # T07: Dissolved group denies former members
                group.status = "dissolved"
                group.dissolved_at = datetime.now(timezone.utc)
                await db.flush()

                await expect_denied(
                    db,
                    group.id,
                    alice.id,
                )

                print("[PASS] Dissolved group denied")

                # T08: Nonexistent conversation
                await expect_denied(
                    db,
                    uuid.uuid4(),
                    alice.id,
                )

                print("[PASS] Nonexistent conversation denied")

            finally:
                await db.rollback()
                print("[INFO] Test transaction rolled back")

    finally:
        await engine.dispose()

    print("[SUCCESS] All conversation access tests passed")


if __name__ == "__main__":
    asyncio.run(main())