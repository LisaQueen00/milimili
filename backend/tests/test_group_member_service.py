import asyncio
import uuid

from sqlalchemy import select

from app.db.session import AsyncSessionLocal, engine
from app.models import ConversationMember, User
from app.services.conversation_service import (
    ConversationUserUnavailableError,
    GroupNotAvailableError,
    GroupPermissionDeniedError,
    add_group_member,
    create_group_conversation,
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
                outsider = make_user("outsider")
                disabled = make_user(
                    "disabled",
                    status="disabled",
                )

                db.add_all([
                    creator,
                    alice,
                    bob,
                    outsider,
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

                # T01: Creator adds Alice
                membership = await add_group_member(
                    db,
                    group.id,
                    creator.id,
                    alice.id,
                )

                assert membership.user_id == alice.id
                print("[PASS] Creator added a member")

                # T02: Repeated addition reuses membership
                repeated = await add_group_member(
                    db,
                    group.id,
                    creator.id,
                    alice.id,
                )

                assert repeated.user_id == alice.id
                assert (
                    repeated.conversation_id
                    == membership.conversation_id
                )

                print("[PASS] Repeated addition reused membership")

                # T03: Alice adds Bob
                await add_group_member(
                    db,
                    group.id,
                    alice.id,
                    bob.id,
                )

                print("[PASS] Ordinary member invited another user")

                # T04: Outsider cannot invite
                await expect_error(
                    GroupPermissionDeniedError,
                    lambda: add_group_member(
                        db,
                        group.id,
                        outsider.id,
                        disabled.id,
                    ),
                )

                print("[PASS] Nonmember invitation rejected")

                # T05: Disabled user cannot be added
                await expect_error(
                    ConversationUserUnavailableError,
                    lambda: add_group_member(
                        db,
                        group.id,
                        creator.id,
                        disabled.id,
                    ),
                )

                print("[PASS] Disabled target rejected")

                # T06: Nonexistent user cannot be added
                await expect_error(
                    ConversationUserUnavailableError,
                    lambda: add_group_member(
                        db,
                        group.id,
                        creator.id,
                        uuid.uuid4(),
                    ),
                )

                print("[PASS] Nonexistent target rejected")

                # Verify actual group members
                result = await db.scalars(
                    select(ConversationMember.user_id).where(
                        ConversationMember.conversation_id
                        == group.id
                    )
                )

                assert set(result.all()) == {
                    creator.id,
                    alice.id,
                    bob.id,
                }

                print("[PASS] Group memberships verified")

                # Disabled group member cannot invite others
                alice.status = "disabled"
                await db.flush()

                await expect_error(
                    GroupPermissionDeniedError,
                    lambda: add_group_member(
                        db,
                        group.id,
                        alice.id,
                        outsider.id,
                    ),
                )

                assert await db.get(
                    ConversationMember,
                    (group.id, outsider.id),
                ) is None

                print("[PASS] Disabled inviter rejected")

                # Restore Alice's status
                alice.status = "active"
                await db.flush()

                # T07: Dissolved group rejects additions
                group.status = "dissolved"

                from datetime import datetime, timezone

                group.dissolved_at = datetime.now(timezone.utc)
                await db.flush()

                await expect_error(
                    GroupNotAvailableError,
                    lambda: add_group_member(
                        db,
                        group.id,
                        creator.id,
                        outsider.id,
                    ),
                )

                print("[PASS] Dissolved group rejected addition")

            finally:
                await db.rollback()
                print("[INFO] Test transaction rolled back")

    finally:
        await engine.dispose()

    print("[SUCCESS] All group member tests passed")


if __name__ == "__main__":
    asyncio.run(main())