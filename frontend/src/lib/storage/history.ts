import type { MilimiliDatabase } from './database'
import { loadUnread } from './unread'
import { savePreference } from './preferences'
import { clearUnread } from '../../features/messaging/unread'

export async function deleteLocalMessage(db: MilimiliDatabase, id: string) {
  await db.transaction('rw', [db.messages, db.resourceReferences, db.transferTasks,
    db.pendingUpdates, db.surfaceDrafts, db.deliveries], async () => {
    const refs = await db.resourceReferences.where('message').equals(id).primaryKeys()
    await db.transferTasks.where('remote').anyOf(refs).delete()
    await db.resourceReferences.bulkDelete(refs)
    await db.surfaceDrafts.where('message_id').equals(id).delete()
    await db.pendingUpdates.where('target_message_id').equals(id).delete()
    await db.deliveries.where('message_id').equals(id).delete()
    await db.messages.delete(id)
  })
}

export async function clearConversationHistory(
  db: MilimiliDatabase,
  conversationId: string,
): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.pendingUpdates, db.surfaceDrafts,
      db.transferTasks, db.resourceReferences,
      db.messages,
      db.outgoing,
      db.deliveries,
      db.preferences,
    ],
    async () => {
      await db.pendingUpdates.where('conversation_id').equals(conversationId).delete()
      await db.transferTasks.where('conversation').equals(conversationId).and(t=>!!t.message).delete()
      await db.resourceReferences.where('conversation').equals(conversationId).delete()
      await db.surfaceDrafts.where('conversation_id').equals(conversationId).delete()
      await db.messages
        .where('conversation_id')
        .equals(conversationId)
        .delete()

      await db.outgoing
        .where('payload.conversation_id')
        .equals(conversationId)
        .and(item=>!item.payload.resource_ids)
        .delete()

      await db.deliveries
        .where('conversation_id')
        .equals(conversationId)
        .delete()

      const unread = await loadUnread(db)

      await savePreference(
        db,
        'unread',
        clearUnread(unread, conversationId),
      )
    },
  )
}

export interface LocalHistoryStats {
  messageCount: number
  conversationCount: number
  outgoingCount: number
  pendingCount: number
  deliveryCount: number
  estimatedBytes: number
}

export async function getLocalHistoryStats(
  db: MilimiliDatabase,
): Promise<LocalHistoryStats> {
  return db.transaction(
    'r',
    [db.messages, db.outgoing, db.deliveries, db.surfaceDrafts, db.pendingUpdates],
    async () => {
      const messages = await db.messages.toArray()
      const outgoing = await db.outgoing.toArray()
      const deliveries = await db.deliveries.toArray()

      const drafts = await db.surfaceDrafts.toArray()
      const pending = await db.pendingUpdates.toArray()
      const conversationIds = new Set([
        ...messages.map((message) => message.conversation_id),
        ...outgoing.map((message) => message.payload.conversation_id),
      ])

      const estimatedBytes = new TextEncoder().encode(
        JSON.stringify({ messages, outgoing, deliveries, drafts, pending }),
      ).byteLength

      return {
        messageCount: messages.length,
        conversationCount: conversationIds.size,
        outgoingCount: outgoing.length,
        pendingCount: outgoing.filter(
          (message) =>
            message.status === 'sending' ||
            message.status === 'unknown',
        ).length,
        deliveryCount: deliveries.length,
        estimatedBytes,
      }
    },
  )
}

export async function clearAllHistory(
  db: MilimiliDatabase,
): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.pendingUpdates, db.surfaceDrafts,
      db.transferTasks, db.resourceReferences,
      db.messages,
      db.outgoing,
      db.deliveries,
      db.preferences,
    ],
    async () => {
      await db.pendingUpdates.clear()
      await db.transferTasks.filter(t=>!!t.message).delete()
      await db.resourceReferences.clear()
      await db.surfaceDrafts.clear()
      await db.messages.clear()
      await db.outgoing.filter(item=>!item.payload.resource_ids).delete()
      await db.deliveries.clear()
      await savePreference(db, 'unread', {})
    },
  )
}
