import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_authenticated_user
from app.db.session import get_db
from app.realtime.conversations import notify_conversation_updated
from app.models.user import User
from app.services.user_service import list_contactable_users
from app.services.conversation_service import (
    ConversationUserUnavailableError,
    SelfConversationError,
    create_group_conversation,
    get_or_create_direct_conversation,
)


router = APIRouter(
    prefix="/conversations",
    tags=["conversations"],
)


class ContactableUserResponse(BaseModel):
    id: uuid.UUID
    username: str
    display_name: str


class CreateDirectConversationRequest(BaseModel):
    target_user_id: uuid.UUID

class CreateGroupConversationRequest(BaseModel):
    name: str

class ConversationResponse(BaseModel):
    id: uuid.UUID
    type: str
    status: str


@router.post(
    "/direct",
    response_model=ConversationResponse,
)
async def create_direct_conversation_endpoint(
    data: CreateDirectConversationRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[
        User,
        Depends(get_authenticated_user),
    ],
):
    try:
        conversation = await get_or_create_direct_conversation(
            db=db,
            current_user_id=current_user.id,
            target_user_id=data.target_user_id,
        )

        updated_id = conversation.id
        affected_users = {current_user.id, data.target_user_id}
        await db.commit()
        await notify_conversation_updated(updated_id, affected_users)

    except SelfConversationError:
        raise HTTPException(
            status_code=400,
            detail="Cannot create a conversation with yourself",
        )

    except ConversationUserUnavailableError:
        raise HTTPException(
            status_code=404,
            detail="Target user is unavailable",
        )

    return ConversationResponse(
        id=conversation.id,
        type=conversation.type,
        status=conversation.status,
    )


@router.post(
    "/groups",
    response_model=ConversationResponse,
    status_code=201,
)
async def create_group_conversation_endpoint(
    data: CreateGroupConversationRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[
        User,
        Depends(get_authenticated_user),
    ],
):
    conversation = await create_group_conversation(
        db=db,
        creator_id=current_user.id,
        name=data.name,
    )

    updated_id = conversation.id
    affected_users = {current_user.id}
    await db.commit()
    await notify_conversation_updated(updated_id, affected_users)

    return ConversationResponse(
        id=conversation.id,
        type=conversation.type,
        status=conversation.status,
    )


from app.services.conversation_service import (
    GroupNotAvailableError,
    GroupPermissionDeniedError,
    GroupCreatorCannotLeaveError,
    add_group_member,
    join_group_by_link,
    leave_group,
    remove_group_member,
    dissolve_group,
)


async def collect_member_ids(
    db: AsyncSession,
    conversation_id: uuid.UUID,
) -> set[uuid.UUID]:
    result = await db.scalars(
        select(ConversationMember.user_id).where(
            ConversationMember.conversation_id == conversation_id,
        )
    )

    return set(result.all())


class AddGroupMemberRequest(BaseModel):
    target_user_id: uuid.UUID


@router.post(
    "/groups/{conversation_id}/members",
    status_code=204,
)
async def add_group_member_endpoint(
    conversation_id: uuid.UUID,
    data: AddGroupMemberRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_authenticated_user)],
):
    try:
        await add_group_member(
            db,
            conversation_id,
            current_user.id,
            data.target_user_id,
        )
        affected_users = await collect_member_ids(db, conversation_id)
        await db.commit()
        await notify_conversation_updated(conversation_id, affected_users)
    except GroupNotAvailableError:
        raise HTTPException(404, "Group not found or unavailable")
    except GroupPermissionDeniedError:
        raise HTTPException(403, "Permission denied")


@router.post(
    "/groups/{conversation_id}/join",
    status_code=204,
)
async def join_group_endpoint(
    conversation_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_authenticated_user)],
):
    try:
        await join_group_by_link(db, conversation_id, current_user.id)
        affected_users = await collect_member_ids(db, conversation_id)
        await db.commit()
        await notify_conversation_updated(conversation_id, affected_users)
    except GroupNotAvailableError:
        raise HTTPException(404, "Group not found or unavailable")
    except GroupPermissionDeniedError:
        raise HTTPException(403, "Permission denied")


@router.post(
    "/groups/{conversation_id}/leave",
    status_code=204,
)
async def leave_group_endpoint(
    conversation_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_authenticated_user)],
):
    try:
        await leave_group(db, conversation_id, current_user.id)
        affected_users = await collect_member_ids(db, conversation_id)
        affected_users.add(current_user.id)
        await db.commit()
        await notify_conversation_updated(conversation_id, affected_users)
    except GroupNotAvailableError:
        raise HTTPException(404, "Group not found or unavailable")
    except (GroupPermissionDeniedError, GroupCreatorCannotLeaveError):
        raise HTTPException(403, "Permission denied")


@router.delete(
    "/groups/{conversation_id}/members/{target_user_id}",
    status_code=204,
)
async def remove_group_member_endpoint(
    conversation_id: uuid.UUID,
    target_user_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_authenticated_user)],
):
    try:
        await remove_group_member(
            db,
            conversation_id,
            current_user.id,
            target_user_id,
        )
        affected_users = await collect_member_ids(db, conversation_id)
        affected_users.add(target_user_id)
        await db.commit()
        await notify_conversation_updated(conversation_id, affected_users)
    except GroupNotAvailableError:
        raise HTTPException(404, "Group not found or unavailable")
    except GroupPermissionDeniedError:
        raise HTTPException(403, "Permission denied")


@router.post(
    "/groups/{conversation_id}/dissolve",
    response_model=ConversationResponse,
)
async def dissolve_group_endpoint(
    conversation_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[User, Depends(get_authenticated_user)],
):
    try:
        conversation = await dissolve_group(
            db,
            conversation_id,
            current_user.id,
        )
        affected_users = await collect_member_ids(db, conversation_id)
        await db.commit()
        await notify_conversation_updated(conversation_id, affected_users)
    except GroupNotAvailableError:
        raise HTTPException(404, "Group not found or unavailable")
    except GroupPermissionDeniedError:
        raise HTTPException(403, "Permission denied")

    return ConversationResponse(
        id=conversation.id,
        type=conversation.type,
        status=conversation.status,
    )


from sqlalchemy import select

from app.models.conversation_member import ConversationMember
from app.services.conversation_service import (
    ConversationAccessDeniedError,
    get_accessible_conversation,
)


class ConversationMemberResponse(BaseModel):
    user_id: uuid.UUID
    display_name: str


@router.get(
    "/{conversation_id}/members",
    response_model=list[ConversationMemberResponse],
)
async def list_conversation_members_endpoint(
    conversation_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[
        User,
        Depends(get_authenticated_user),
    ],
):
    try:
        await get_accessible_conversation(
            db,
            conversation_id,
            current_user.id,
        )
    except ConversationAccessDeniedError:
        raise HTTPException(
            status_code=404,
            detail="Conversation not found or inaccessible",
        )

    result = await db.execute(
        select(
            ConversationMember.user_id,
            User.display_name,
        )
        .join(
            User,
            User.id == ConversationMember.user_id,
        )
        .where(
            ConversationMember.conversation_id == conversation_id,
        )
        .order_by(User.display_name, ConversationMember.user_id)
    )

    return [
        ConversationMemberResponse(
            user_id=user_id,
            display_name=display_name,
        )
        for user_id, display_name in result.all()
    ]



from datetime import datetime

from app.models.conversation import Conversation


class ConversationListItem(BaseModel):
    id: uuid.UUID
    type: str
    name: str | None
    status: str
    created_at: datetime


@router.get(
    "",
    response_model=list[ConversationListItem],
)
async def list_conversations_endpoint(
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[
        User,
        Depends(get_authenticated_user),
    ],
):
    result = await db.execute(
        select(Conversation)
        .join(
            ConversationMember,
            ConversationMember.conversation_id == Conversation.id,
        )
        .where(
            ConversationMember.user_id == current_user.id,
            Conversation.status == "active",
        )
        .order_by(
            Conversation.created_at.desc(),
            Conversation.id.desc(),
        )
    )

    return [
        ConversationListItem(
            id=conversation.id,
            type=conversation.type,
            name=conversation.name,
            status=conversation.status,
            created_at=conversation.created_at,
        )
        for conversation in result.scalars().all()
    ]



class ConversationDetailResponse(BaseModel):
    id: uuid.UUID
    type: str
    name: str | None
    status: str
    created_at: datetime
    created_by: uuid.UUID

@router.get(
    "/contacts",
    response_model=list[ContactableUserResponse],
)
async def list_contacts_endpoint(
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[
        User,
        Depends(get_authenticated_user),
    ],
):
    users = await list_contactable_users(
        db,
        current_user.id,
    )

    return [
        ContactableUserResponse(
            id=user.id,
            username=user.username,
            display_name=user.display_name,
        )
        for user in users
    ]


@router.get(
    "/{conversation_id}",
    response_model=ConversationDetailResponse,
)
async def get_conversation_endpoint(
    conversation_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_user: Annotated[
        User,
        Depends(get_authenticated_user),
    ],
):
    try:
        conversation = await get_accessible_conversation(
            db,
            conversation_id,
            current_user.id,
        )
    except ConversationAccessDeniedError:
        raise HTTPException(
            status_code=404,
            detail="Conversation not found or inaccessible",
        )

    return ConversationDetailResponse(
        id=conversation.id,
        type=conversation.type,
        name=conversation.name,
        status=conversation.status,
        created_at=conversation.created_at,
        created_by=conversation.created_by,
    )