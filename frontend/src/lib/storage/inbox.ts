import { loadPreference } from './preferences'
import { addUnread } from './unread'
import type { MilimiliDatabase } from './database'
import type { Message, Outcome } from '../../types/message'

export async function persist(
  db: MilimiliDatabase, account: string, message: Message, viewing: boolean,
): Promise<{ outcome: Outcome; notify: boolean }> {
  return db.transaction('rw', [db.messages, db.outgoing, db.processed, db.preferences], async () => {
    const previous = await db.processed.get(message.id)
    if (previous) return { outcome: previous.outcome, notify: false }
    const mine = message.sender_id === account
    const existing = await db.messages.get(message.id)
    const blocked = await loadPreference<Record<string, boolean>>(db, 'blocked', {})
    const discard = !existing && !mine && blocked[message.sender_id]
    const outcome = discard ? 'discarded_by_local_policy' : 'saved'
    await db.processed.add({ id: message.id, outcome, until: Date.now() + 37 * 86400000 })
    if (discard || existing) return { outcome, notify: false }
    await db.messages.add(message)
    if (mine) await db.outgoing.delete(message.client_message_id)
    else if (!viewing) await addUnread(db, message.conversation_id)
    return { outcome, notify: !mine && !viewing }
  })
}
