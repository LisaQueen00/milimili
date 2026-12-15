import type { Message } from '../../types/message'

export type MessageStore = Record<string, Message[]>

export function insertMessage(
  store: MessageStore,
  message: Message,
): MessageStore {
  const conversationId = message.conversation_id
  const messages = store[conversationId] ?? []

  if (messages.some((item) => item.id === message.id)) {
    return store
  }

  const updated = [...messages, message].sort((a, b) => {
    if (a.sequence !== null && b.sequence !== null) {
      return a.sequence - b.sequence
    }

    return a.created_at.localeCompare(b.created_at)
  })

  return {
    ...store,
    [conversationId]: updated,
  }
}
