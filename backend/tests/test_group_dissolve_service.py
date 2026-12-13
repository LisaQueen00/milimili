import asyncio
import uuid

from sqlalchemy import select

from app.db.session import AsyncSessionLocal, engine
from app.models import ConversationMember, User
from app.services.conversation_service import (
    GroupNotAvailableError,
    GroupPermissionDeniedError,
    add_group_member,
    create_group_conversation,
    dissolve_group,
    join_group_by_link,
    leave_group,
    remove_group_member,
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
                bob = make_user("bob")
                outsider = make_user("outsider")

                db.add_all([
                    creator,
                    alice,
                    bob,
                    outsider,
                ])
                await db.flush()

                print("[PASS] Temporary users created")

                # Create two test groups
                group = await create_group_conversation(
                    db,
                    creator.id,
                    "Family Group",
                )

                disabled_creator_group = (
                    await create_group_conversation(
                        db,
                        creator.id,
                        "Another Group",
                    )
                )

                await add_group_member(
                    db,
                    group.id,
                    creator.id,
                    alice.id,
                )

                print("[PASS] Test groups and members created")

                # T01: Ordinary member cannot dissolve
                await expect_error(
                    GroupPermissionDeniedError,
                    lambda: dissolve_group(
                        db,
                        group.id,
                        alice.id,
                    ),
                )

                print("[PASS] Ordinary member dissolution rejected")

                # T02: Outsider cannot dissolve
                await expect_error(
                    GroupPermissionDeniedError,
                    lambda: dissolve_group(
                        db,
                        group.id,
                        outsider.id,
                    ),
                )

                print("[PASS] Nonmember dissolution rejected")

                # T03: Creator dissolves group
                dissolved = await dissolve_group(
                    db,
                    group.id,
                    creator.id,
                )

                assert dissolved.id == group.id
                assert dissolved.status == "dissolved"
                assert dissolved.dissolved_at is not None

                print("[PASS] Creator dissolved group")
                print("[PASS] Dissolved state verified")

                # T04: Memberships remain
                result = await db.scalars(
                    select(ConversationMember.user_id).where(
                        ConversationMember.conversation_id == group.id
                    )
                )

                assert set(result.all()) == {
                    creator.id,
                    alice.id,
                }

                print("[PASS] Memberships retained")

                # T05: Repeated dissolution is rejected
                await expect_error(
                    GroupNotAvailableError,
                    lambda: dissolve_group(
                        db,
                        group.id,
                        creator.id,
                    ),
                )

                print("[PASS] Repeated dissolution rejected")

                # T06: Dissolved group blocks member operations
                await expect_error(
                    GroupNotAvailableError,
                    lambda: add_group_member(
                        db,
                        group.id,
                        creator.id,
                        bob.id,
                    ),
                )

                await expect_error(
                    GroupNotAvailableError,
                    lambda: join_group_by_link(
                        db,
                        group.id,
                        bob.id,
                    ),
                )

                await expect_error(
                    GroupNotAvailableError,
                    lambda: leave_group(
                        db,
                        group.id,
                        alice.id,
                    ),
                )

                await expect_error(
                    GroupNotAvailableError,
                    lambda: remove_group_member(
                        db,
                        group.id,
                        creator.id,
                        alice.id,
                    ),
                )

                print("[PASS] Dissolved group blocks member operations")

                # T07: Nonexistent group cannot be dissolved
                await expect_error(
                    GroupNotAvailableError,
                    lambda: dissolve_group(
                        db,
                        uuid.uuid4(),
                        creator.id,
                    ),
                )

                print("[PASS] Nonexistent group rejected")

                # T08: Disabled creator cannot dissolve
                creator.status = "disabled"
                await db.flush()

                await expect_error(
                    GroupPermissionDeniedError,
                    lambda: dissolve_group(
                        db,
                        disabled_creator_group.id,
                        creator.id,
                    ),
                )

                print("[PASS] Disabled creator rejected")

            finally:
                await db.rollback()
                print("[INFO] Test transaction rolled back")

    finally:
        await engine.dispose()

    print("[SUCCESS] All group dissolution tests passed")


if __name__ == "__main__":
    asyncio.run(main())