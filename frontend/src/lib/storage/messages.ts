import type { MilimiliDatabase } from './database'
import type { Message } from '../../types/message'
import {
  insertMessage,
  type MessageStore,
} from '../../features/messaging/messageStore'

export async function saveMessage(
  db: MilimiliDatabase,
  message: Message,
): Promise<void> {
  await db.messages.put(message)
}

export async function loadMessages(
  db: MilimiliDatabase,
): Promise<MessageStore> {
  const messages = await db.messages.toArray()

  return messages.reduce<MessageStore>(
    (store, message) => insertMessage(store, message),
    {},
  )
}

export async function loadConversationMessages(
  db: MilimiliDatabase,
  conversationId: string,
): Promise<Message[]> {
  const messages = await db.messages
    .where('conversation_id')
    .equals(conversationId)
    .toArray()

  const store = messages.reduce<MessageStore>(
    (store, message) => insertMessage(store, message),
    {},
  )

  return store[conversationId] ?? []
}
