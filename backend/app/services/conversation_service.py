import uuid

from sqlalchemy import select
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