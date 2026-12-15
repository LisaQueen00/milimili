import { apiRequest } from './client'
import type {
  ConversationResponse,
  ConversationListItem,
  ConversationDetail,
  ConversationMember,
} from '../../types/conversation'

export function listConversations() {
  return apiRequest<ConversationListItem[]>('/conversations')
}

export function getConversation(conversationId: string) {
  return apiRequest<ConversationDetail>(
    `/conversations/${conversationId}`,
  )
}

export function listConversationMembers(conversationId: string) {
  return apiRequest<ConversationMember[]>(
    `/conversations/${conversationId}/members`,
  )
}

export function createDirectConversation(targetUserId: string) {
  return apiRequest<ConversationResponse>('/conversations/direct', {
    method: 'POST',
    body: JSON.stringify({
      target_user_id: targetUserId,
    }),
  })
}

export function createGroupConversation(name: string) {
  return apiRequest<ConversationResponse>('/conversations/groups', {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}

export function addGroupMember(
  conversationId: string,
  targetUserId: string,
) {
  return apiRequest<void>(
    `/conversations/groups/${conversationId}/members`,
    {
      method: 'POST',
      body: JSON.stringify({
        target_user_id: targetUserId,
      }),
    },
  )
}

export function removeGroupMember(
  conversationId: string,
  targetUserId: string,
) {
  return apiRequest<void>(
    `/conversations/groups/${conversationId}/members/${targetUserId}`,
    { method: 'DELETE' },
  )
}

export function leaveGroup(conversationId: string) {
  return apiRequest<void>(
    `/conversations/groups/${conversationId}/leave`,
    { method: 'POST' },
  )
}

export function dissolveGroup(conversationId: string) {
  return apiRequest<ConversationResponse>(
    `/conversations/groups/${conversationId}/dissolve`,
    { method: 'POST' },
  )
}

export function joinGroup(conversationId: string) {
  return apiRequest<void>(
    `/conversations/groups/${conversationId}/join`,
    { method: 'POST' },
  )
}
