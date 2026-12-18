import { apiRequest } from '../api/client'
import type { MessageDeliveredEvent, OutgoingMessage, SendMessageResult } from '../../types/message'
import { persist, inboxTables } from './inbox'
import { sendMessage } from '../realtime/messages'
import type { MilimiliDatabase } from './database'

export async function syncReceipts(db: MilimiliDatabase, ids: string[], active: () => boolean) {
  const events = await apiRequest<MessageDeliveredEvent[]>('/messages/receipts', {
    method: 'POST', body: JSON.stringify(ids),
  })
  if (active()) await db.deliveries.bulkPut(events)
}

export async function transmit(
  db: MilimiliDatabase, account: string, item: OutgoingMessage, active: () => boolean,
) {
  if (!active() || !item.envelope) return
  let result: SendMessageResult
  try {
    result = await sendMessage(item.payload, item.envelope)
  } catch {
    result = { ok: false, error: 'unknown' }
  }
  if (!active()) return
  const id = item.payload.client_message_id
  const updates = result.ok && (item.payload.target_message_id || item.payload.ui)
    ? await import('./updates') : undefined
  await db.transaction('rw', inboxTables(db), async () => {
    const saved = await db.outgoing.get(id)
    if (!saved || !active()) return
    if (result.ok) {
      await persist(db, account, {
        ...saved.payload, sender_id: account, id: result.message_id,
        sequence: result.sequence, created_at: result.created_at, reliable: true,
        expires_at: result.expires_at,
      }, true, updates)
      await db.outgoing.delete(id)
      return
    }
    const retryable = ['unknown', 'pending', 'capacity', 'unauthorized'].includes(result.error)
    const attempts = (saved.attempts ?? 0) + 1
    if (!retryable && saved.payload.resource_ids) {
      await db.transferTasks.where('remote').anyOf(saved.payload.resource_ids).modify( { state: 'failed', publicationFailed: true, error: result.error })
    }
    await db.outgoing.put({
      ...saved, attempts, error: result.error, status: retryable ? 'unknown' : 'failed',
      retryAt: Date.now() + Math.min(300000, 1000 * 2 ** Math.min(attempts, 9)),
    })
  })
  // A receipt may have arrived while this ID existed only in the outgoing queue.
  if (result.ok && result.duplicate && active()) {
    try {
      await syncReceipts(db, [result.message_id], active)
    } catch {
      console.warn('Receipt sync deferred until reconnect')
    }
  }
}
