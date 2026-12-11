from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.role_permission import RolePermission


ROLE_CHAINS = {
    "member": ("member",),
    "operator": ("member", "operator"),
    "super_admin": ("member", "operator", "super_admin"),
}


async def get_effective_permissions(
    db: AsyncSession,
    role: str,
) -> set[str]:
    role_chain = ROLE_CHAINS.get(role)

    if role_chain is None:
        return set()

    result = await db.scalars(
        select(RolePermission).where(
            RolePermission.role.in_(role_chain)
        )
    )

    role_records = result.all()

    # Missing role configuration: deny permissions.
    if {record.role for record in role_records} != set(role_chain):
        return set()

    permissions = set()

    for record in role_records:
        permissions.update(record.permissions)

    return permissions