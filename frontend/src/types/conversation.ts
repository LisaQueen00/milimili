export type ConversationType = 'direct' | 'group'

export type ConversationStatus = 'active' | 'dissolved'

export interface ConversationResponse {
  id: string
  type: ConversationType
  status: ConversationStatus
}

export interface ConversationListItem extends ConversationResponse {
  name: string | null
  created_at: string
}

export interface ConversationDetail extends ConversationListItem {
  created_by: string
}

export interface ConversationMember {
  user_id: string
  display_name: string
}

export interface ConversationView extends ConversationListItem {
  created_by: string
  displayName: string
  avatarId: string
  members: ConversationMember[]
}
