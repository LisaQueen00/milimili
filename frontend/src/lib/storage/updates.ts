import { checkMedia } from '../a2ui/media'
import { patch } from '../a2ui/runtime'
import type { Message, Outcome } from '../../types/message'
import type { MilimiliDatabase } from './database'

export async function receive(
  db: MilimiliDatabase, account: string, event: Message, id: string,
): Promise<Outcome> {
  const root = await db.messages.get(id)
  if (!root && await db.processed.get(id)) return 'discarded_by_history_policy'
  if (root && (!root.ui || root.conversation_id !== event.conversation_id ||
      (event.operation !== 'message.action' && event.sender_id !== root.sender_id))) {
    return 'rejected_invalid_content'
  }
  if (root?.closed && event.operation === 'message.update') return 'saved'
  const pending = db.pendingUpdates.where('target_message_id').equals(id)
  if ((!root || event.mode === 'delta' && (event.revision ?? 0) > (root.revision ?? 0) + 1)
      && (await pending.count() >= 32 || await db.pendingUpdates.count() >= 256)) {
    throw Error('等待更新空间不足')
  }
  await db.pendingUpdates.put({ ...event, target_message_id: id })
  if (root && await drain(db, account, root, event.id)) return 'rejected_invalid_content'
  return 'saved'
}

export async function drain(db: MilimiliDatabase, account: string, root: Message, incoming?: string) {
  const queue = await db.pendingUpdates.where('target_message_id').equals(root.id).sortBy('revision')
  if (!queue.length) return
  let rejected = false
  const remove: string[] = []
  let gap = root.waiting ? (root.revision ?? 0) + 1 : 0
  for (const event of queue) {
    const revision = event.revision ?? 0
    remove.push(event.id)
    if (!root.ui || root.conversation_id !== event.conversation_id) continue
    if (event.action) {
      if (event.sender_id === account) {
        root.lastAction = event.id
        root.lastSubmission = event.client_message_id
      } else if (root.sender_id === account) {
        root.actions = { ...root.actions, [event.id]: {
          sender: event.sender_id, revision, action: event.action,
        } }
      }
      continue
    }
    if (event.sender_id !== root.sender_id) continue
    if (event.feedback && event.source_action_id && account !== root.sender_id) {
      const key = event.source_action_id
      if ((root.responses?.[key]?.revision ?? 0) < revision) {
        if ((event.sequence ?? 0) > (root.responseSequence ?? 0)) {
          root.latestResponse = key
          root.responseSequence = event.sequence ?? 0
        }
        root.responses = { ...root.responses, [key]: { revision, feedback: event.feedback } }
      }
      continue
    }
    if (root.closed || !event.ui || revision <= (root.revision ?? 0)) continue
    if (event.mode !== 'snapshot' && revision !== (root.revision ?? 0) + 1) {
      gap = revision
      remove.pop()
      continue
    }
    try {
      root.ui = checkMedia(patch(root.ui, event.ui, event.mode === 'snapshot'),root.resource_ids)
      root.revision = revision
      root.content = event.content
      root.closed = event.closed
    } catch {
      // Previously queued operations were already acknowledged as durably buffered.
      if (event.id === incoming) rejected = true
      gap = revision
    }
  }
  root.waiting = gap > (root.revision ?? 0)
  await db.pendingUpdates.bulkDelete(remove)
  await db.pendingUpdates.where('target_message_id').equals(root.id)
    .filter(m => (m.revision ?? 0) <= (root.revision ?? 0)).delete()
  const surfaces = new Set(root.ui?.messages.flatMap(packet => {
    const create = packet.createSurface as { surfaceId: string } | undefined
    return create ? [create.surfaceId] : []
  }))
  const accepted = root.lastAction && root.responses?.[root.lastAction]?.feedback.status === 'accepted'
  const drafts = await db.surfaceDrafts.where('message_id').equals(root.id).toArray()
  for (const draft of drafts) {
    if (root.closed || !surfaces.has(draft.surface_id)) {
      await db.surfaceDrafts.delete([root.id, draft.surface_id])
    } else if (accepted && draft.submitted && draft.submitted === root.lastSubmission) {
      for (const field of draft.submittedFields ?? []) delete draft.values[field]
      delete draft.submitted
      delete draft.submittedFields
      if (Object.keys(draft.values).length) await db.surfaceDrafts.put(draft)
      else await db.surfaceDrafts.delete([root.id, draft.surface_id])
    }
  }
  await db.messages.put(root)
  return rejected
}
