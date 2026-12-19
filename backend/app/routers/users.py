from app.realtime.sessions import disconnect_invalid_sessions
from typing import Annotated
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import require_permission
from app.db.session import get_db
from app.models.user import User
from app.services.user_service import (
    InvalidRoleError,
    ProtectedAccountError,
    UserNotFoundError,
    UsernameAlreadyExistsError,
    assign_user_role,
    create_member,
    disable_user,
    enable_user,
    reset_member_password,
)


router = APIRouter(prefix="/users", tags=["users"])


class CreateMemberRequest(BaseModel):
    username: str = Field(
        min_length=3,
        max_length=32,
        pattern=r"^[a-z][a-z0-9_]*$",
    )
    display_name: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=12, max_length=1024)


class MemberResponse(BaseModel):
    id: uuid.UUID
    username: str
    display_name: str
    role: str
    status: str


class ResetPasswordRequest(BaseModel):
    new_password: str = Field(
        min_length=12,
        max_length=1024,
    )


class AssignRoleRequest(BaseModel):
    role: str = Field(min_length=1, max_length=32)

@router.post(
    "",
    response_model=MemberResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_member_endpoint(
    data: CreateMemberRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    operator: Annotated[
        User,
        Depends(require_permission("user:create")),
    ],
):
    try:
        user = await create_member(
            db=db,
            username=data.username,
            display_name=data.display_name,
            password=data.password,
        )

        await db.commit()

    except UsernameAlreadyExistsError:
        raise HTTPException(
            status_code=409,
            detail="Username already exists",
        )

    except IntegrityError as exc:
        await db.rollback()

        # 处理并发请求导致的用户名唯一约束冲突
        if (
            getattr(exc.orig, "sqlstate", None) == "23505"
            and getattr(
                exc.orig.diag, "constraint_name", None
            ) == "users_username_key"
        ):
            raise HTTPException(
                status_code=409,
                detail="Username already exists",
            ) from exc

        raise

    return MemberResponse(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        role=user.role,
        status=user.status,
    )


@router.patch(
    "/{user_id}/disable",
    response_model=MemberResponse,
)
async def disable_user_endpoint(
    user_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    operator: Annotated[
        User,
        Depends(require_permission("user:disable")),
    ],
):
    try:
        user = await disable_user(db, user_id)
        await db.commit()
        await disconnect_invalid_sessions(user_id)

    except UserNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    except ProtectedAccountError:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account cannot be disabled",
        )

    return MemberResponse(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        role=user.role,
        status=user.status,
    )


@router.post(
    "/{user_id}/reset-password",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def reset_password_endpoint(
    user_id: uuid.UUID,
    data: ResetPasswordRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    operator: Annotated[
        User,
        Depends(require_permission("user:reset_password")),
    ],
):
    try:
        await reset_member_password(
            db=db,
            user_id=user_id,
            new_password=data.new_password,
        )

        await db.commit()
        await disconnect_invalid_sessions(user_id)

    except UserNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    except ProtectedAccountError:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account cannot be reset",
        )


@router.patch(
    "/{user_id}/enable",
    response_model=MemberResponse,
)
async def enable_user_endpoint(
    user_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    operator: Annotated[
        User,
        Depends(require_permission("user:enable")),
    ],
):
    try:
        user = await enable_user(db, user_id)
        await db.commit()

    except UserNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    except ProtectedAccountError:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account cannot be enabled",
        )

    return MemberResponse(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        role=user.role,
        status=user.status,
    )


@router.patch(
    "/{user_id}/role",
    response_model=MemberResponse,
)
async def assign_user_role_endpoint(
    user_id: uuid.UUID,
    data: AssignRoleRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    administrator: Annotated[
        User,
        Depends(require_permission("user:assign_role")),
    ],
):
    try:
        user = await assign_user_role(
            db=db,
            user_id=user_id,
            new_role=data.role,
        )

        await db.commit()
        await disconnect_invalid_sessions(user_id)

    except UserNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    except InvalidRoleError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid role assignment",
        )

    except ProtectedAccountError:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account's role cannot be changed",
        )

    return MemberResponse(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        role=user.role,
        status=user.status,
    )

@router.delete("/{user_id}", status_code=204)
async def delete_account(
    user_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    operator: Annotated[User, Depends(require_permission("user:disable"))],
):
    if operator.role != "super_admin":
        raise HTTPException(403, "Access denied")
    try:
        user = await disable_user(db, user_id)
    except UserNotFoundError:
        raise HTTPException(404, "User not found") from None
    except ProtectedAccountError:
        raise HTTPException(403, "Protected account") from None
    user.status = "deleted"
    user.username = "!" + uuid.uuid4().hex[:31]
    user.display_name = "已删除用户"
    await db.commit()
    await disconnect_invalid_sessions(user_id)
