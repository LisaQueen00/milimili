import asyncio
import getpass

from sqlalchemy import select

from app.core.security import hash_password
from app.db.session import AsyncSessionLocal, engine
from app.models.role_permission import RolePermission
from app.models.user import User


async def create_admin(password: str) -> None:
    async with AsyncSessionLocal() as session:
        existing_user = await session.scalar(
            select(User.id).limit(1)
        )

        if existing_user is not None:
            raise RuntimeError(
                "Bootstrap refused: users already exist."
            )

        role = await session.get(RolePermission, "super_admin")

        if role is None:
            raise RuntimeError(
                "super_admin role not found. Run seed_roles first."
            )

        admin = User(
            username="administrator",
            display_name="Administrator",
            password_hash=hash_password(password),
            role="super_admin",
            status="active",
        )

        session.add(admin)
        await session.commit()

        print("Administrator account created successfully.")


def read_password() -> str:
    password = getpass.getpass("Administrator password: ")
    confirmation = getpass.getpass("Confirm password: ")

    if password != confirmation:
        raise ValueError("Passwords do not match.")

    if len(password) < 12:
        raise ValueError("Password must be at least 12 characters.")

    return password


async def main() -> None:
    try:
        async with AsyncSessionLocal() as session:
            existing_user = await session.scalar(
                select(User.id).limit(1)
            )

            if existing_user is not None:
                raise RuntimeError(
                    "Bootstrap refused: users already exist."
                )

        password = read_password()
        await create_admin(password)
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())