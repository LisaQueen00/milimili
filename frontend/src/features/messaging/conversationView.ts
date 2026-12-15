import type {
  ConversationDetail,
  ConversationMember,
  ConversationView,
} from '../../types/conversation'

export function toConversationView(
  conversation: ConversationDetail,
  members: ConversationMember[],
  currentUserId: string,
): ConversationView {
  const peer = members.find(
    (member) => member.user_id !== currentUserId,
  )

  const isDirect = conversation.type === 'direct'

  return {
    ...conversation,
    members,
    displayName: isDirect
      ? peer?.display_name ?? '未知成员'
      : conversation.name ?? '未命名群聊',
    avatarId: isDirect
      ? peer?.user_id ?? conversation.id
      : conversation.id,
  }
}