import Dexie, { type Table } from 'dexie'
import type { LocalFile, Reference, Transfer } from '../resources/model'
import type {
  Message, Outcome,
  OutgoingMessage,
  MessageDeliveredEvent,
} from '../../types/message'

import { getServerUrl } from '../config/server'

export interface LocalPreference {
  key: string
  value: unknown
}

export class MilimiliDatabase extends Dexie {
  localResources!: Table<LocalFile, string>
  resourceReferences!: Table<Reference, string>
  transferTasks!: Table<Transfer, string>
  pendingUpdates!: Table<Message & { target_message_id: string }, string>
  surfaceDrafts!: Table<{
    message_id: string
    surface_id: string
    conversation_id: string
    submitted?: string
    submittedFields?: string[]
    values: Record<string, unknown>
    updated_at: number
  }, [string, string]>
  processed!: Table<{ id: string; outcome: Outcome; until: number }, string>
  messages!: Table<Message, string>
  outgoing!: Table<OutgoingMessage, string>
  deliveries!: Table<
    MessageDeliveredEvent,
    [string, string]
  >
  preferences!: Table<LocalPreference, string>

  constructor(userId: string) {
    const serverKey = encodeURIComponent(getServerUrl())

    super(`milimili-${serverKey}-${userId}`)
    this.version(1).stores({
      messages:
        'id, conversation_id, [conversation_id+sequence]',
      outgoing:
        'payload.client_message_id, payload.conversation_id, status',
      deliveries:
        '[message_id+recipient_id], message_id, conversation_id',
      preferences:
        'key',
    })
    this.version(2).stores({ processed: 'id, until' }).upgrade(async tx => {
      await tx.table('outgoing').toCollection().modify((item: OutgoingMessage) => {
        if (!item.envelope && item.status !== 'accepted') {
          item.status = 'unknown'
          item.error = '升级前发送结果未知，请确认后重新发送'
        }
      })
    })
    this.version(3).stores({
      pendingUpdates: 'id, [target_message_id+revision], target_message_id, conversation_id, expires_at',
      surfaceDrafts: '[message_id+surface_id], message_id, conversation_id',
    })
    this.version(4).stores({
      localResources: 'sha256',
      resourceReferences: 'id, message, conversation, sha256',
      transferTasks: 'id, conversation, state, remote, file.sha256',
    })
  }
}
