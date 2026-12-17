import Dexie, { type Table } from 'dexie'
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
  }
}
