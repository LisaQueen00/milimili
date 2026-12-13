import asyncio
import uuid
from datetime import datetime, timezone

from app.db.session import AsyncSessionLocal, engine
from app.models import ConversationMember, User
from app.services.conversation_service import (
    GroupCreatorCannotLeaveError,
    GroupNotAvailableError,
    GroupPermissionDeniedError,
    add_group_member,
    create_group_conversation,
    join_group_by_link,
    leave_group,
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

                def make_user(suffix):
                    return User(
                        username=f"{prefix}_{suffix}",
                        display_name=f"Test {suffix}",
                        password_hash="unused",
                        role="member",
                        status="active",
                    )

                creator = make_user("creator")
                alice = make_user("alice")
                outsider = make_user("outsider")

                db.add_all([creator, alice, outsider])
                await db.flush()

                print("[PASS] Temporary users created")

                group = await create_group_conversation(
                    db,
                    creator.id,
                    "Family Group",
                )

                await add_group_member(
                    db,
                    group.id,
                    creator.id,
                    alice.id,
                )

                print("[PASS] Test group and members created")

                # T01: Alice leaves the group
                await leave_group(
                    db,
                    group.id,
                    alice.id,
                )

                print("[PASS] Ordinary member left group")

                # T02: Alice's membership was physically deleted
                membership = await db.get(
                    ConversationMember,
                    (group.id, alice.id),
                )

                assert membership is None

                print("[PASS] Membership physically deleted")

                # T03: Alice rejoins using the group link
                new_membership = await join_group_by_link(
                    db,
                    group.id,
                    alice.id,
                )

                assert new_membership.user_id == alice.id

                print("[PASS] Former member rejoined by link")

                # T04: Creator cannot leave
                await expect_error(
                    GroupCreatorCannotLeaveError,
                    lambda: leave_group(
                        db,
                        group.id,
                        creator.id,
                    ),
                )

                print("[PASS] Group creator cannot leave")

                # T05: Outsider cannot leave
                await expect_error(
                    GroupPermissionDeniedError,
                    lambda: leave_group(
                        db,
                        group.id,
                        outsider.id,
                    ),
                )

                print("[PASS] Nonmember cannot leave")

                # Disabled member cannot leave
                alice.status = "disabled"
                await db.flush()

                await expect_error(
                    GroupPermissionDeniedError,
                    lambda: leave_group(
                        db,
                        group.id,
                        alice.id,
                    ),
                )

                assert await db.get(
                    ConversationMember,
                    (group.id, alice.id),
                ) is not None

                print("[PASS] Disabled member cannot leave")

                # Restore status for subsequent tests
                alice.status = "active"
                await db.flush()

                # T06: Dissolved group rejects leaving
                group.status = "dissolved"
                group.dissolved_at = datetime.now(timezone.utc)
                await db.flush()

                await expect_error(
                    GroupNotAvailableError,
                    lambda: leave_group(
                        db,
                        group.id,
                        alice.id,
                    ),
                )

                print("[PASS] Dissolved group rejects leaving")

                # T07: Nonexistent group rejects leaving
                await expect_error(
                    GroupNotAvailableError,
                    lambda: leave_group(
                        db,
                        uuid.uuid4(),
                        alice.id,
                    ),
                )

                print("[PASS] Nonexistent group rejected")

            finally:
                await db.rollback()
                print("[INFO] Test transaction rolled back")

    finally:
        await engine.dispose()

    print("[SUCCESS] All group leave tests passed")


if __name__ == "__main__":
    asyncio.run(main())