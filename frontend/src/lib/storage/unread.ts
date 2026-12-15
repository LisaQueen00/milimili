import type { MilimiliDatabase } from './database'
import {
  incrementUnread,
  clearUnread,
  type UnreadStore,
} from '../../features/messaging/unread'
import {
  loadPreference,
  savePreference,
} from './preferences'

export function loadUnread(db: MilimiliDatabase) {
  return loadPreference<UnreadStore>(db, 'unread', {})
}

export async function addUnread(
  db: MilimiliDatabase,
  conversationId: string,
) {
  const current = await loadUnread(db)

  await savePreference(
    db,
    'unread',
    incrementUnread(current, conversationId),
  )
}

export async function markConversationRead(
  db: MilimiliDatabase,
  conversationId: string,
) {
  await db.transaction('rw', db.preferences, async () => {
    const current = await loadUnread(db)
    const updated = clearUnread(current, conversationId)

    if (updated !== current) {
      await savePreference(db, 'unread', updated)
    }
  })
}
