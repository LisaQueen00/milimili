import asyncio
import uuid
from datetime import datetime, timezone

from app.db.session import AsyncSessionLocal, engine
from app.models import ConversationMember, User
from app.services.conversation_service import (
    GroupNotAvailableError,
    GroupPermissionDeniedError,
    add_group_member,
    create_group_conversation,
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
                disabled_member = make_user("disabled")

                db.add_all([
                    creator,
                    alice,
                    bob,
                    outsider,
                    disabled_member,
                ])
                await db.flush()

                print("[PASS] Temporary users created")

                group = await create_group_conversation(
                    db,
                    creator.id,
                    "Family Group",
                )

                for user in [alice, bob, disabled_member]:
                    await add_group_member(
                        db,
                        group.id,
                        creator.id,
                        user.id,
                    )

                print("[PASS] Test group and members created")

                # T01: Creator removes Alice
                await remove_group_member(
                    db,
                    group.id,
                    creator.id,
                    alice.id,
                )

                print("[PASS] Creator removed member")

                # T02: Membership was physically deleted
                membership = await db.get(
                    ConversationMember,
                    (group.id, alice.id),
                )

                assert membership is None
                print("[PASS] Membership physically deleted")

                # T03: Bob cannot remove another member
                await expect_error(
                    GroupPermissionDeniedError,
                    lambda: remove_group_member(
                        db,
                        group.id,
                        bob.id,
                        disabled_member.id,
                    ),
                )

                print("[PASS] Ordinary member removal rejected")

                # T04: Outsider cannot remove a member
                await expect_error(
                    GroupPermissionDeniedError,
                    lambda: remove_group_member(
                        db,
                        group.id,
                        outsider.id,
                        bob.id,
                    ),
                )

                print("[PASS] Nonmember removal rejected")

                # T05: Creator cannot remove themselves
                await expect_error(
                    GroupPermissionDeniedError,
                    lambda: remove_group_member(
                        db,
                        group.id,
                        creator.id,
                        creator.id,
                    ),
                )

                print("[PASS] Creator self-removal rejected")

                # T06: Cannot remove someone not in group
                await expect_error(
                    GroupPermissionDeniedError,
                    lambda: remove_group_member(
                        db,
                        group.id,
                        creator.id,
                        outsider.id,
                    ),
                )

                print("[PASS] Missing membership rejected")

                # T07: Disabled member can still be removed
                disabled_member.status = "disabled"
                await db.flush()

                await remove_group_member(
                    db,
                    group.id,
                    creator.id,
                    disabled_member.id,
                )

                assert await db.get(
                    ConversationMember,
                    (group.id, disabled_member.id),
                ) is None

                print("[PASS] Disabled member removed")

                # Verify a disabled creator cannot remove members
                creator.status = "disabled"
                await db.flush()

                await expect_error(
                    GroupPermissionDeniedError,
                    lambda: remove_group_member(
                        db,
                        group.id,
                        creator.id,
                        bob.id,
                    ),
                )

                assert await db.get(
                    ConversationMember,
                    (group.id, bob.id),
                ) is not None

                print("[PASS] Disabled creator removal rejected")

                # Restore creator status for subsequent tests
                creator.status = "active"
                await db.flush()

                # T08: Dissolved group rejects removals
                group.status = "dissolved"
                group.dissolved_at = datetime.now(timezone.utc)
                await db.flush()

                await expect_error(
                    GroupNotAvailableError,
                    lambda: remove_group_member(
                        db,
                        group.id,
                        creator.id,
                        bob.id,
                    ),
                )

                print("[PASS] Dissolved group removal rejected")

                # T09: Nonexistent group rejects removals
                await expect_error(
                    GroupNotAvailableError,
                    lambda: remove_group_member(
                        db,
                        uuid.uuid4(),
                        creator.id,
                        bob.id,
                    ),
                )

                print("[PASS] Nonexistent group rejected")

            finally:
                await db.rollback()
                print("[INFO] Test transaction rolled back")

    finally:
        await engine.dispose()

    print("[SUCCESS] All group removal tests passed")


if __name__ == "__main__":
    asyncio.run(main())