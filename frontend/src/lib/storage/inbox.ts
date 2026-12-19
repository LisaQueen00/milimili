import { loadPreference } from './preferences'
import { addUnread } from './unread'
import type { MilimiliDatabase } from './database'
import type { Message, Outcome, EncryptedEvent } from '../../types/message'
import type { Attachment } from '../resources/model'

export function inboxTables(db: MilimiliDatabase) {
  return [db.messages, db.outgoing, db.processed, db.preferences, db.pendingUpdates, db.surfaceDrafts,
    db.transferTasks, db.resourceReferences, db.localResources]
}

export async function persist(
  db: MilimiliDatabase, account: string, incoming: Message & { attachments?: Attachment[] }, viewing: boolean,
  prepared?: typeof import('./updates'),
  sealed?: EncryptedEvent,
): Promise<{ outcome: Outcome; notify: boolean }> {
  const { attachments, ...message } = incoming
  const updates = message.target_message_id || message.ui
    ? prepared ?? await import('./updates') : undefined
  return db.transaction('rw', inboxTables(db), async () => {
    const previous = await db.processed.get(message.id)
    if (previous) return { outcome: previous.outcome, notify: false }
    if (message.invalid) {
      const outcome = 'rejected_invalid_content'
      await db.processed.add({ id: message.id, outcome, until: Date.now() + 37 * 86400000 })
      return { outcome, notify: false }
    }
    const mine = message.sender_id === account
    const existing = await db.messages.get(message.id)
    const blocked = await loadPreference<Record<string, boolean>>(db, 'blocked', {})
    const discard = !existing && !mine && blocked[message.sender_id]
    const outcome = !discard && message.target_message_id && updates
      ? await updates.receive(db, account, message, message.target_message_id)
      : discard ? 'discarded_by_local_policy' : 'saved'
    await db.processed.add({ id: message.id, outcome, until: Date.now() + 37 * 86400000 })
    if (discard || existing || message.target_message_id) {
      if (discard) await db.pendingUpdates.where('target_message_id').equals(message.id).delete()
      return { outcome, notify: false }
    }
    await db.messages.add(message)
    for (const attachment of attachments ?? []) {
      if (!sealed) throw Error('Missing sealed resource descriptor')
      const { id, name, mime, size, sha256 } = attachment
      const conversation = message.conversation_id
      await db.resourceReferences.add({ id, message: message.id, conversation, sha256 })
      await db.transferTasks.add({
        id, remote: id, message: message.id, conversation, direction: 'download',
        state: 'messageAck', progress: 0, attempts: 0, retryAt: 0,
        file: { name, mime, size, sha256 }, sealed,
      })
    }
    if (mine && !attachments && message.resource_ids) {
      for(const remote of message.resource_ids){
        const task=await db.transferTasks.where('remote').equals(remote).first()
        if(!task || (task.batch ?? task.id)!==message.client_message_id) throw Error('Missing upload')
        await db.resourceReferences.add({ id:remote,message:message.id,
          conversation:task.conversation,sha256:task.file.sha256 })
        await db.transferTasks.update(task.id,{state:'done',message:message.id,publicationFailed:false})
      }
    }
    if (updates) await updates.drain(db, account, message)
    if (mine) await db.outgoing.delete(message.client_message_id)
    else if (!viewing) await addUnread(db, message.conversation_id)
    return { outcome, notify: !mine && !viewing }
  })
}
