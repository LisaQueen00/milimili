import asyncio

from sqlalchemy.dialects.postgresql import insert

from app.db.session import AsyncSessionLocal, engine
from app.models.role_permission import RolePermission


INITIAL_ROLES = [
    {
        "role": "member",
        "permissions": [
            "chat:read",
            "chat:send",
            "profile:update",
            "session:list",
            "session:revoke",
        ],
    },
    {
        "role": "operator",
        "permissions": [
            "user:create",
            "user:disable",
            "user:enable",
            "user:reset_password",
        ],
    },
    {
        "role": "super_admin",
        "permissions": [
            "user:assign_role",
            "system:configure",
        ],
    },
]


async def main():
    async with AsyncSessionLocal() as session:
        statement = insert(RolePermission).values(INITIAL_ROLES)

        statement = statement.on_conflict_do_update(
            index_elements=["role"],
            set_={
                "permissions": statement.excluded.permissions,
            },
        )

        await session.execute(statement)
        await session.commit()

    await engine.dispose()
    print("Initial roles seeded successfully.")


if __name__ == "__main__":
    asyncio.run(main())