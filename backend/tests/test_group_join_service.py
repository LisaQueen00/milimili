import asyncio
import uuid
from datetime import datetime, timezone

from sqlalchemy import select

from app.db.session import AsyncSessionLocal, engine
from app.models import ConversationMember, User
from app.services.conversation_service import (
    ConversationUserUnavailableError,
    GroupNotAvailableError,
    create_group_conversation,
    join_group_by_link,
)


async def expect_error(error_type, operation):
    try:
        await operation()
    except error_type:
        return

    raise AssertionError(
        f"Expected {error_type.__name__}"
    )


async def main():
    try:
        async with AsyncSessionLocal() as db:
            try:
                prefix = f"test_{uuid.uuid4().hex[:12]}"

                def make_user(suffix, status="active"):
                    return User(
                        username=f"{prefix}_{suffix}",
                        display_name=f"Test {suffix}",
                        password_hash="unused",
                        role="member",
                        status=status,
                    )

                creator = make_user("creator")
                alice = make_user("alice")
                bob = make_user("bob")
                disabled = make_user(
                    "disabled",
                    status="disabled",
                )

                db.add_all([
                    creator,
                    alice,
                    bob,
                    disabled,
                ])
                await db.flush()

                print("[PASS] Temporary users created")

                group = await create_group_conversation(
                    db,
                    creator.id,
                    "Family Group",
                )

                print("[PASS] Test group created")

                # T01: Alice joins using the group ID
                membership = await join_group_by_link(
                    db,
                    group.id,
                    alice.id,
                )

                assert membership.user_id == alice.id
                assert membership.conversation_id == group.id

                print("[PASS] User joined group by link")

                # T02: Repeated join reuses the membership
                repeated = await join_group_by_link(
                    db,
                    group.id,
                    alice.id,
                )

                assert repeated is membership

                print("[PASS] Repeated join reused membership")

                # T03: Bob joins without a prior invitation
                bob_membership = await join_group_by_link(
                    db,
                    group.id,
                    bob.id,
                )

                assert bob_membership.user_id == bob.id

                print("[PASS] Nonmember joined by link")

                # Verify group memberships
                result = await db.scalars(
                    select(ConversationMember.user_id).where(
                        ConversationMember.conversation_id == group.id
                    )
                )

                assert set(result.all()) == {
                    creator.id,
                    alice.id,
                    bob.id,
                }

                print("[PASS] Group memberships verified")

                # T04: Disabled user cannot join
                await expect_error(
                    ConversationUserUnavailableError,
                    lambda: join_group_by_link(
                        db,
                        group.id,
                        disabled.id,
                    ),
                )

                print("[PASS] Disabled user rejected")

                # T05: Nonexistent user cannot join
                await expect_error(
                    ConversationUserUnavailableError,
                    lambda: join_group_by_link(
                        db,
                        group.id,
                        uuid.uuid4(),
                    ),
                )

                print("[PASS] Nonexistent user rejected")

                # T06: Nonexistent group cannot be joined
                await expect_error(
                    GroupNotAvailableError,
                    lambda: join_group_by_link(
                        db,
                        uuid.uuid4(),
                        alice.id,
                    ),
                )

                print("[PASS] Nonexistent group rejected")

                # T07: Dissolved group cannot be joined
                group.status = "dissolved"
                group.dissolved_at = datetime.now(timezone.utc)

                await db.flush()

                await expect_error(
                    GroupNotAvailableError,
                    lambda: join_group_by_link(
                        db,
                        group.id,
                        bob.id,
                    ),
                )

                print("[PASS] Dissolved group rejected")

            finally:
                await db.rollback()
                print("[INFO] Test transaction rolled back")

    finally:
        await engine.dispose()

    print("[SUCCESS] All group join tests passed")


if __name__ == "__main__":
    asyncio.run(main())