import uuid
from datetime import datetime, timezone
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.conversation import Conversation
from app.models.conversation_member import ConversationMember
from app.models.user import User


class SelfConversationError(Exception):
    pass


class ConversationUserUnavailableError(Exception):
    pass


async def validate_direct_users(
    db: AsyncSession,
    current_user_id: uuid.UUID,
    target_user_id: uuid.UUID,
) -> None:
    if current_user_id == target_user_id:
        raise SelfConversationError(
            "Cannot create a conversation with yourself"
        )

    result = await db.scalars(
        select(User.id)
        .where(
            User.id.in_([
                current_user_id,
                target_user_id,
            ]),
            User.status == "active",
        )
        .order_by(User.id)
        .with_for_update(key_share=True)
    )

    active_user_ids = set(result.all())

    if active_user_ids != {
        current_user_id,
        target_user_id,
    }:
        raise ConversationUserUnavailableError(
            "Conversation participant is unavailable"
        )


async def find_direct_conversation(
    db: AsyncSession,
    current_user_id: uuid.UUID,
    target_user_id: uuid.UUID,
) -> Conversation | None:
    user_1_id, user_2_id = sorted([
        current_user_id,
        target_user_id,
    ])

    conversation = await db.scalar(
        select(Conversation).where(
            Conversation.type == "direct",
            Conversation.direct_user_1_id == user_1_id,
            Conversation.direct_user_2_id == user_2_id,
        )
    )

    return conversation


async def get_or_create_direct_conversation(
    db: AsyncSession,
    current_user_id: uuid.UUID,
    target_user_id: uuid.UUID,
) -> Conversation:
    # 1. Validate participants
    await validate_direct_users(
        db,
        current_user_id,
        target_user_id,
    )

    # 2. Reuse an existing conversation
    existing = await find_direct_conversation(
        db,
        current_user_id,
        target_user_id,
    )

    if existing is not None:
        return existing

    # 3. Normalize user ordering
    user_1_id, user_2_id = sorted([
        current_user_id,
        target_user_id,
    ])

    # 4. Attempt to create the conversation atomically
    stmt = (
        insert(Conversation)
        .values(
            type="direct",
            created_by=current_user_id,
            direct_user_1_id=user_1_id,
            direct_user_2_id=user_2_id,
        )
        .on_conflict_do_nothing(
            constraint="uq_conversations_direct_pair",
        )
        .returning(Conversation.id)
    )

    result = await db.execute(stmt)
    new_conversation_id = result.scalar_one_or_none()

    # 5. Another transaction already created it
    if new_conversation_id is None:
        existing = await find_direct_conversation(
            db,
            current_user_id,
            target_user_id,
        )

        if existing is None:
            raise RuntimeError(
                "Conversation conflict could not be resolved"
            )

        return existing

    # 6. Create memberships for the new conversation
    db.add_all([
        ConversationMember(
            conversation_id=new_conversation_id,
            user_id=current_user_id,
        ),
        ConversationMember(
            conversation_id=new_conversation_id,
            user_id=target_user_id,
        ),
    ])

    await db.flush()

    # 7. Return the newly created conversation
    conversation = await db.get(
        Conversation,
        new_conversation_id,
    )

    if conversation is None:
        raise RuntimeError(
            "New conversation could not be loaded"
        )

    return conversation


async def create_group_conversation(
    db: AsyncSession,
    creator_id: uuid.UUID,
    name: str,
) -> Conversation:
    group_name = name.strip()

    if not group_name or len(group_name) > 128:
        raise ValueError(
            "Group name must contain 1 to 128 characters"
        )

    creator = await db.scalar(
        select(User)
        .where(
            User.id == creator_id,
            User.status == "active",
        )
        .with_for_update(key_share=True)
    )

    if creator is None:
        raise ConversationUserUnavailableError(
            "Group creator is unavailable"
        )

    conversation = Conversation(
        type="group",
        name=group_name,
        created_by=creator_id,
    )

    db.add(conversation)
    await db.flush()

    db.add(
        ConversationMember(
            conversation_id=conversation.id,
            user_id=creator_id,
        )
    )

    await db.flush()

    return conversation






class GroupNotAvailableError(Exception):
    pass


class GroupPermissionDeniedError(Exception):
    pass


async def add_group_member(
    db: AsyncSession,
    conversation_id: uuid.UUID,
    actor_id: uuid.UUID,
    target_user_id: uuid.UUID,
) -> ConversationMember:
    # 1. Lock and validate the group
    group = await db.scalar(
        select(Conversation)
        .where(
            Conversation.id == conversation_id,
            Conversation.type == "group",
            Conversation.status == "active",
        )
        .with_for_update()
    )

    if group is None:
        raise GroupNotAvailableError(
            "Group is unavailable"
        )

    # 2. Verify and lock the active group member
    actor = await db.scalar(
        select(User)
        .join(
            ConversationMember,
            ConversationMember.user_id == User.id,
        )
        .where(
            ConversationMember.conversation_id == conversation_id,
            User.id == actor_id,
            User.status == "active",
        )
        .with_for_update(
            of=User,
            key_share=True,
        )
    )

    if actor is None:
        raise GroupPermissionDeniedError(
            "Actor is not an active group member"
        )

    # 3. Validate target user
    target = await db.scalar(
        select(User)
        .where(
            User.id == target_user_id,
            User.status == "active",
        )
        .with_for_update(key_share=True)
    )

    if target is None:
        raise ConversationUserUnavailableError(
            "Target user is unavailable"
        )

    # 4. Reuse existing membership
    membership = await db.get(
        ConversationMember,
        (conversation_id, target_user_id),
    )

    if membership is not None:
        return membership

    # 5. Create membership
    membership = ConversationMember(
        conversation_id=conversation_id,
        user_id=target_user_id,
    )

    db.add(membership)
    await db.flush()

    return membership



async def join_group_by_link(
    db: AsyncSession,
    conversation_id: uuid.UUID,
    user_id: uuid.UUID,
) -> ConversationMember:
    # 1. Lock and validate the group
    group = await db.scalar(
        select(Conversation)
        .where(
            Conversation.id == conversation_id,
            Conversation.type == "group",
            Conversation.status == "active",
        )
        .with_for_update()
    )

    if group is None:
        raise GroupNotAvailableError(
            "Group is unavailable"
        )

    # 2. Validate the joining user
    user = await db.scalar(
        select(User)
        .where(
            User.id == user_id,
            User.status == "active",
        )
        .with_for_update(key_share=True)
    )

    if user is None:
        raise ConversationUserUnavailableError(
            "Joining user is unavailable"
        )

    # 3. Reuse an existing membership
    membership = await db.get(
        ConversationMember,
        (conversation_id, user_id),
    )

    if membership is not None:
        return membership

    # 4. Join the group
    membership = ConversationMember(
        conversation_id=conversation_id,
        user_id=user_id,
    )

    db.add(membership)
    await db.flush()

    return membership



class GroupCreatorCannotLeaveError(Exception):
    pass


async def leave_group(
    db: AsyncSession,
    conversation_id: uuid.UUID,
    user_id: uuid.UUID,
) -> None:
    # 1. Lock and validate the group
    group = await db.scalar(
        select(Conversation)
        .where(
            Conversation.id == conversation_id,
            Conversation.type == "group",
            Conversation.status == "active",
        )
        .with_for_update()
    )

    if group is None:
        raise GroupNotAvailableError(
            "Group is unavailable"
        )

    # 2. The group creator cannot leave
    if group.created_by == user_id:
        raise GroupCreatorCannotLeaveError(
            "Group creator cannot leave the group"
        )

    # 3. Verify the leaving user is active
    user = await db.scalar(
        select(User)
        .where(
            User.id == user_id,
            User.status == "active",
        )
        .with_for_update(key_share=True)
    )

    if user is None:
        raise GroupPermissionDeniedError(
            "Leaving user is unavailable"
        )

    # 4. Verify current membership
    membership = await db.get(
        ConversationMember,
        (conversation_id, user_id),
    )

    if membership is None:
        raise GroupPermissionDeniedError(
            "User is not a group member"
        )

    # 5. Physically remove membership
    await db.delete(membership)
    await db.flush()


async def remove_group_member(
    db: AsyncSession,
    conversation_id: uuid.UUID,
    actor_id: uuid.UUID,
    target_user_id: uuid.UUID,
) -> None:
    # 1. Lock and validate the group
    group = await db.scalar(
        select(Conversation)
        .where(
            Conversation.id == conversation_id,
            Conversation.type == "group",
            Conversation.status == "active",
        )
        .with_for_update()
    )

    if group is None:
        raise GroupNotAvailableError(
            "Group is unavailable"
        )

    # 2. Only the creator can remove members
    if group.created_by != actor_id:
        raise GroupPermissionDeniedError(
            "Only the group creator can remove members"
        )

    # 3. Verify the creator is still active
    actor = await db.scalar(
        select(User)
        .where(
            User.id == actor_id,
            User.status == "active",
        )
        .with_for_update(key_share=True)
    )

    if actor is None:
        raise GroupPermissionDeniedError(
        "Group creator is unavailable"
        )

    # 4. The creator cannot be removed
    if target_user_id == group.created_by:
        raise GroupPermissionDeniedError(
            "Group creator cannot be removed"
        )

    # 5. Verify the target is a group member
    membership = await db.get(
        ConversationMember,
        (conversation_id, target_user_id),
    )

    if membership is None:
        raise GroupPermissionDeniedError(
            "Target user is not a group member"
        )

    # 6. Physically remove the membership
    await db.delete(membership)
    await db.flush()


async def dissolve_group(
    db: AsyncSession,
    conversation_id: uuid.UUID,
    actor_id: uuid.UUID,
) -> Conversation:
    # 1. Lock and validate the group
    group = await db.scalar(
        select(Conversation)
        .where(
            Conversation.id == conversation_id,
            Conversation.type == "group",
            Conversation.status == "active",
        )
        .with_for_update()
    )

    if group is None:
        raise GroupNotAvailableError(
            "Group is unavailable"
        )

    # 2. Only the creator may dissolve the group
    if group.created_by != actor_id:
        raise GroupPermissionDeniedError(
            "Only the group creator can dissolve the group"
        )

    # 3. Ensure the creator's account is active
    actor = await db.scalar(
        select(User)
        .where(
            User.id == actor_id,
            User.status == "active",
        )
        .with_for_update(key_share=True)
    )

    if actor is None:
        raise GroupPermissionDeniedError(
            "Group creator is unavailable"
        )

    # 4. Soft-delete the group
    group.status = "dissolved"
    group.dissolved_at = datetime.now(timezone.utc)

    await db.flush()

    return group


class ConversationAccessDeniedError(Exception):
    pass


async def get_accessible_conversation(
    db: AsyncSession,
    conversation_id: uuid.UUID,
    user_id: uuid.UUID,
) -> Conversation:
    conversation = await db.scalar(
        select(Conversation)
        .join(
            ConversationMember,
            ConversationMember.conversation_id == Conversation.id,
        )
        .join(
            User,
            User.id == ConversationMember.user_id,
        )
        .where(
            Conversation.id == conversation_id,
            Conversation.status == "active",
            ConversationMember.user_id == user_id,
            User.status == "active",
        )
    )

    if conversation is None:
        raise ConversationAccessDeniedError(
            "Conversation is unavailable or access is denied"
        )

    return conversation


async def get_conversation_recipient_ids(
    db: AsyncSession,
    conversation_id: uuid.UUID,
    sender_id: uuid.UUID,
) -> list[uuid.UUID]:
    await get_accessible_conversation(
        db,
        conversation_id,
        sender_id,
    )

    result = await db.scalars(
        select(ConversationMember.user_id)
        .join(
            User,
            User.id == ConversationMember.user_id,
        )
        .where(
            ConversationMember.conversation_id == conversation_id,
            User.status == "active",
        )
    )

    return list(result.all())