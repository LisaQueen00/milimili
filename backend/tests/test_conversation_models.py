import asyncio
import uuid

from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError

from app.db.session import AsyncSessionLocal, engine
from app.models import Conversation, ConversationMember, User


async def expect_integrity_error(
    db,
    obj,
    label,
    expected_constraint,
):
    try:
        async with db.begin_nested():
            db.add(obj)
            await db.flush()

    except IntegrityError as exc:
        actual_constraint = exc.orig.diag.constraint_name

        assert actual_constraint == expected_constraint, (
            f"{label}: expected {expected_constraint}, "
            f"got {actual_constraint}"
        )

        print(f"[PASS] {label}")
        return

    raise AssertionError(
        f"{label}: expected IntegrityError was not raised"
    )

async def main():
    try:
        async with AsyncSessionLocal() as db:
            try:
                # 1. Create temporary test users
                user_a = User(
                    username=f"test_{uuid.uuid4().hex[:16]}",
                    display_name="Test User A",
                    password_hash="unused",
                    role="member",
                    status="active",
                )

                user_b = User(
                    username=f"test_{uuid.uuid4().hex[:16]}",
                    display_name="Test User B",
                    password_hash="unused",
                    role="member",
                    status="active",
                )

                db.add_all([user_a, user_b])
                await db.flush()

                print("[PASS] Temporary users created")

                # 2. Create a direct conversation
                user_1_id, user_2_id = sorted(
                    [user_a.id, user_b.id]
                )

                direct = Conversation(
                    type="direct",
                    created_by=user_a.id,
                    direct_user_1_id=user_1_id,
                    direct_user_2_id=user_2_id,
                )

                db.add(direct)
                await db.flush()

                assert direct.id is not None
                assert direct.status == "active"

                print("[PASS] Direct conversation created")

                # 3. Create a group conversation
                group = Conversation(
                    type="group",
                    name="Test Family Group",
                    created_by=user_a.id,
                )

                db.add(group)
                await db.flush()

                assert group.id is not None
                assert group.status == "active"

                print("[PASS] Group conversation created")

                # 4. Create conversation memberships
                db.add_all([
                    ConversationMember(
                        conversation_id=direct.id,
                        user_id=user_a.id,
                    ),
                    ConversationMember(
                        conversation_id=direct.id,
                        user_id=user_b.id,
                    ),
                    ConversationMember(
                        conversation_id=group.id,
                        user_id=user_a.id,
                    ),
                    ConversationMember(
                        conversation_id=group.id,
                        user_id=user_b.id,
                    ),
                ])

                await db.flush()

                # 5. Verify conversation memberships
                for conversation in [direct, group]:
                    result = await db.execute(
                        select(func.count())
                        .select_from(ConversationMember)
                        .where(
                            ConversationMember.conversation_id
                            == conversation.id
                        )
                    )

                    assert result.scalar_one() == 2

                print("[PASS] Conversation memberships created")
                print("[PASS] Membership counts verified")
                
                # 6. Reject duplicate direct conversation
                await expect_integrity_error(
                    db,
                    Conversation(
                        type="direct",
                        created_by=user_b.id,
                        direct_user_1_id=user_1_id,
                        direct_user_2_id=user_2_id,
                    ),
                    "Duplicate direct conversation rejected",
                    "uq_conversations_direct_pair",
                )

                # 7. Reject reversed direct user ordering
                await expect_integrity_error(
                    db,
                    Conversation(
                        type="direct",
                        created_by=user_a.id,
                        direct_user_1_id=user_2_id,
                        direct_user_2_id=user_1_id,
                    ),
                    "Reversed direct user ordering rejected",
                    "ck_conversations_type_fields",
                )

                # 8. Reject self conversation
                await expect_integrity_error(
                    db,
                    Conversation(
                        type="direct",
                        created_by=user_a.id,
                        direct_user_1_id=user_a.id,
                        direct_user_2_id=user_a.id,
                    ),
                    "Self conversation rejected",
                    "ck_conversations_type_fields",
                )

                # 9. Reject group without name
                await expect_integrity_error(
                    db,
                    Conversation(
                        type="group",
                        created_by=user_a.id,
                    ),
                    "Group without name rejected",
                    "ck_conversations_type_fields",
                )

                # 10. Reject dissolved direct conversation
                await expect_integrity_error(
                    db,
                    Conversation(
                        type="direct",
                        created_by=user_a.id,
                        direct_user_1_id=user_1_id,
                        direct_user_2_id=user_2_id,
                        status="dissolved",
                        dissolved_at=func.now(),
                    ),
                    "Dissolved direct conversation rejected",
                    "ck_conversations_type_fields",
                )

                # 11. Reject inconsistent dissolved state
                await expect_integrity_error(
                    db,
                    Conversation(
                        type="group",
                        name="Invalid Group",
                        created_by=user_a.id,
                        status="dissolved",
                    ),
                    "Inconsistent dissolved state rejected",
                    "ck_conversations_dissolved_at",
                )

                # 12. Reject duplicate membership
                await expect_integrity_error(
                    db,
                    ConversationMember(
                        conversation_id=group.id,
                        user_id=user_a.id,
                    ),
                    "Duplicate membership rejected",
                    "conversation_members_pkey",
                )

                # 13. Reject membership with nonexistent user
                await expect_integrity_error(
                    db,
                    ConversationMember(
                        conversation_id=group.id,
                        user_id=uuid.uuid4(),
                    ),
                    "Nonexistent member rejected",
                    "conversation_members_user_id_fkey",
                )

                # 14. Reject deletion of referenced user
                try:
                    async with db.begin_nested():
                        await db.execute(
                            delete(User).where(
                                User.id == user_b.id
                            )
                        )

                except IntegrityError as exc:
                    actual_constraint = (
                        exc.orig.diag.constraint_name
                    )

                    assert actual_constraint in {
                        "conversations_direct_user_1_id_fkey",
                        "conversations_direct_user_2_id_fkey",
                        "conversation_members_user_id_fkey",
                    }

                    print("[PASS] Referenced user deletion rejected")

                else:
                    raise AssertionError(
                        "Referenced user deletion should fail"
                    )

                # 15. Physically remove a group membership
                group_id = group.id

                await db.execute(
                    delete(ConversationMember).where(
                        ConversationMember.conversation_id
                        == group_id,
                        ConversationMember.user_id
                        == user_b.id,
                    )
                )

                result = await db.execute(
                    select(ConversationMember.user_id).where(
                        ConversationMember.conversation_id
                        == group_id
                    )
                )

                assert result.scalars().all() == [user_a.id]

                print("[PASS] Group membership physically removed")

                # 16. Soft-delete group conversation
                group.status = "dissolved"
                group.dissolved_at = func.now()

                await db.flush()

                result = await db.execute(
                    select(func.count())
                    .select_from(ConversationMember)
                    .where(
                        ConversationMember.conversation_id
                        == group_id
                    )
                )

                assert result.scalar_one() == 1

                print("[PASS] Dissolved group membership retained")

                # 17. Physically delete group conversation
                await db.execute(
                    delete(Conversation).where(
                        Conversation.id == group_id
                    )
                )

                result = await db.execute(
                    select(func.count())
                    .select_from(ConversationMember)
                    .where(
                        ConversationMember.conversation_id
                        == group_id
                    )
                )

                assert result.scalar_one() == 0

                result = await db.execute(
                    select(func.count())
                    .select_from(Conversation)
                    .where(Conversation.id == group_id)
                )

                assert result.scalar_one() == 0

                print("[PASS] Group physically deleted")
                print("[PASS] Membership cascade deletion verified")

            finally:
                await db.rollback()
                print("[INFO] Test transaction rolled back")

    finally:
        await engine.dispose()

    print("[SUCCESS] All conversation model tests passed")







if __name__ == "__main__":
    asyncio.run(main())