import asyncio
import uuid

from app.db.session import AsyncSessionLocal, engine
from app.models.user import User
from app.services.user_service import list_contactable_users


async def main():
    try:
        async with AsyncSessionLocal() as db:
            try:
                prefix = f"test_{uuid.uuid4().hex[:12]}"

                # 1. Create temporary test users
                current_user = User(
                    username=f"{prefix}_current",
                    display_name="Current User",
                    password_hash="unused",
                    role="member",
                    status="active",
                )

                active_member = User(
                    username=f"{prefix}_member",
                    display_name="Active Member",
                    password_hash="unused",
                    role="member",
                    status="active",
                )

                active_operator = User(
                    username=f"{prefix}_operator",
                    display_name="Active Operator",
                    password_hash="unused",
                    role="operator",
                    status="active",
                )

                disabled_member = User(
                    username=f"{prefix}_disabled",
                    display_name="Disabled Member",
                    password_hash="unused",
                    role="member",
                    status="disabled",
                )

                db.add_all([
                    current_user,
                    active_member,
                    active_operator,
                    disabled_member,
                ])

                await db.flush()

                print("[PASS] Temporary users created")

                # 2. Query contactable users
                users = await list_contactable_users(
                    db=db,
                    current_user_id=current_user.id,
                )

                user_ids = {user.id for user in users}

                # 3. Verify active member is included
                assert active_member.id in user_ids
                print("[PASS] Active member included")

                # 4. Verify disabled member is excluded
                assert disabled_member.id not in user_ids
                print("[PASS] Disabled member excluded")

                # 5. Verify current user is excluded
                assert current_user.id not in user_ids
                print("[PASS] Current user excluded")

                # 6. Verify role does not restrict visibility
                assert active_operator.id in user_ids
                print("[PASS] Active operator included")

                # 7. Verify all returned users are active
                assert all(
                    user.status == "active"
                    for user in users
                )

                print("[PASS] All returned users are active")

                # 8. Verify username ordering
                usernames = [
                    user.username for user in users
                ]

                assert usernames == sorted(usernames)

                print("[PASS] Username ordering verified")

            finally:
                await db.rollback()
                print("[INFO] Test transaction rolled back")

    finally:
        await engine.dispose()

    print("[SUCCESS] All contactable user tests passed")


if __name__ == "__main__":
    asyncio.run(main())